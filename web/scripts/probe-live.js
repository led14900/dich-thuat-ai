/**
 * Chạy trên máy Airender, trong container web:
 *   docker compose exec web node scripts/probe-live.js            (tự tạo câu mẫu tiếng Việt bằng TTS)
 *   docker compose exec web node scripts/probe-live.js mau.wav    (PCM16 LE mono, raw 16 kHz hoặc WAV)
 *   docker compose exec web node scripts/probe-live.js --tab [mau.wav]
 *     Thử đúng đường phụ đề trực tiếp của âm thanh tab: model chép lời Live + model chữ dịch từng đoạn.
 *     In mọi khung chép lời (để biết bản tạm là chữ cộng dồn hay từng mẩu), rồi các dòng GỐC / DỊCH mà
 *     người dùng sẽ thấy, kèm độ trễ và số token của từng lượt dịch.
 * Gửi tối đa 10 giây (--tab: 30 giây) rồi 3 giây im lặng. Chỉ dùng mẫu không nhạy cảm: khung trả về có cả lời nói.
 * Đổi model: CABIN_PROBE_MODEL, CABIN_PROBE_TRANSCRIBE, CABIN_PROBE_TEXT.
 */
require('../server/env').loadEnv();
const fs = require('node:fs');
const WebSocket = require('ws');
const { quote } = require('../server/cabin/live-models');
const { makeSetup, makeTranscribeSetup } = require('../server/cabin/frames');
const { TEXT_TOKENS_PER_MIN } = require('../server/cabin/live-models');
const { subtitles } = require('../server/cabin/subtitles');
const { createTranslator } = require('../server/cabin/translator');

const ARGS = process.argv.slice(2);
const TAB = ARGS.includes('--tab');
const FILE = ARGS.find(a => !a.startsWith('--'));
const TRANSCRIBE = process.env.CABIN_PROBE_TRANSCRIBE || 'google/gemini-transcribe-live-1';
const TEXT = process.env.CABIN_PROBE_TEXT || 'google/gemini-3.5-flash-lite';

const MODEL = process.env.CABIN_PROBE_MODEL || 'google/gemini-live-1';
const KEY = process.env.AI_API_KEY;
let RATE = 16000;
const SAMPLE = TAB
  // Nói liền mạch nhiều câu, giống video: để thấy các đoạn được chốt và dịch trong lúc lời nói còn tiếp.
  ? 'Xin chào các bạn. Hôm nay chúng ta bàn về kế hoạch kinh doanh quý một và ngân sách quảng cáo cho sản phẩm mới. Doanh thu quý trước tăng mười hai phần trăm so với cùng kỳ, chủ yếu nhờ thị trường miền Nam. Tuy nhiên chi phí vận chuyển cũng tăng, nên chúng ta cần xem lại hợp đồng với các đối tác giao hàng trước cuối tháng này.'
  : 'Xin chào các bạn. Hôm nay chúng ta bàn về kế hoạch kinh doanh quý một và ngân sách quảng cáo cho sản phẩm mới.';

function pcm(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF') return bytes;
  if (bytes.toString('ascii', 8, 12) !== 'WAVE') return null;
  let valid = false;
  for (let i = 12; i + 8 <= bytes.length;) {
    const tag = bytes.toString('ascii', i, i + 4);
    const size = bytes.readUInt32LE(i + 4);
    i += 8;
    if (i + size > bytes.length) return null;
    if (tag === 'fmt ' && size >= 16) {
      // ProxyAI nhận PCM 8–192 kHz và tự đổi về 16 kHz: giữ nguyên tần số của file WAV.
      valid = bytes.readUInt16LE(i) === 1 && bytes.readUInt16LE(i + 2) === 1 && bytes.readUInt16LE(i + 14) === 16;
      if (valid) RATE = bytes.readUInt32LE(i + 4);
    }
    if (tag === 'data' && valid) return bytes.subarray(i, i + size);
    i += size + size % 2;
  }
  return null;
}

function print(frame) {
  const line = JSON.stringify(frame, (k, v) => {
    if (/^(session_token|api_key|authorization)$/i.test(k)) return '[ẩn]';
    if (typeof v !== 'string') return v;
    const text = v.replaceAll(KEY, '[ẩn]');
    return k === 'data' && text.length > 48 ? `${text.slice(0, 48)}… (${text.length})` : text;
  });
  console.log(line.replaceAll(KEY, '[ẩn]'));
}

async function main() {
  if (!process.env.AI_BASE_URL || !KEY) {
    console.error('Cần AI_BASE_URL và AI_API_KEY (web/.env hoặc biến môi trường của container).');
    process.exitCode = 1;
    return;
  }
  const file = FILE || await sample();
  const raw = pcm(file);
  const audio = raw?.subarray(0, RATE * 2 * (TAB ? 30 : 10));
  const FRAME = RATE * 2 * 80 / 1000;
  if (!audio?.length || audio.length % 2) {
    console.error('Cần PCM16 LE mono 16 kHz (raw hoặc WAV).');
    process.exitCode = 1;
    return;
  }

  const live = process.env.AI_BASE_URL.replace(/\/+$/, '') + '/live';
  const headers = { Authorization: `Bearer ${KEY}` };
  const res = await fetch(`${live}/models`, { headers, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!res.ok) throw new Error();
  const body = await res.json();
  const models = body.data || body.models || body;
  for (const { id, kind, usd_per_minute, stage } of models) print({ id, kind, usd_per_minute, stage });
  // Đúng khung setup relay gửi: phiên dịch theo câu sang tiếng Anh.
  const offer = quote(models, { cabin_model: MODEL, cabin_markup: '1' });
  let setup = offer && makeSetup({ target_lang: 'en' }, MODEL, offer);
  let engine, report = () => {};
  if (TAB) {
    if (!models.some(m => m.id === TRANSCRIBE && m.kind === 'transcribe')) {
      console.error('Không có model chép lời', TRANSCRIBE, 'trong /v1/live/models.');
      process.exitCode = 1;
      return;
    }
    // Đúng khung setup relay gửi cho âm thanh tab; người nói để máy tự nhận như mặc định của trang.
    [setup] = makeTranscribeSetup({ target_lang: 'en' }, TRANSCRIBE);
    [engine, report] = subtitleProbe();
  }
  if (!setup) {
    console.error('Không có model hội thoại', MODEL, 'trong /v1/live/models.');
    process.exitCode = 1;
    return;
  }
  print(setup);

  const ws = new WebSocket(live.replace(/^http/, 'ws'), { headers, handshakeTimeout: 10000 });
  const send = frame => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  let timer, closing, offset = 0;
  const timeout = setTimeout(() => {
    process.exitCode = 1;
    console.error('Quá thời gian dò Live.');
    ws.terminate();
  }, TAB ? 70000 : 40000);
  ws.on('open', () => send(setup));
  ws.on('message', raw => {
    let frame;
    try {
      frame = JSON.parse(raw);
      print(frame);
    } catch {
      console.error('Khung không phải JSON, số byte:', raw.length);
      return;
    }
    if (frame.type === 'error') process.exitCode = 1;
    engine?.receive(frame);
    if (frame.type !== 'setup_complete' || timer) return;
    timer = setInterval(() => {
      // Sau câu nói gửi thêm 3 giây im lặng để máy nhận biết lúc dừng nói và chốt câu.
      if (offset < audio.length + RATE * 2 * 3) {
        const chunk = offset < audio.length ? audio.subarray(offset, offset + FRAME) : Buffer.alloc(FRAME);
        send({ type: 'audio', mime_type: `audio/pcm;rate=${RATE}`, data: chunk.toString('base64') });
        offset += FRAME;
      } else {
        clearInterval(timer);
        console.log('→ media_end');
        send({ type: 'media_end' });
        closing = setTimeout(async () => {
          send({ type: 'close' });
          ws.close(1000);
          engine?.flush();
          await engine?.drain(8000);
          report();
        }, 5000);
      }
    }, 80);
  });
  ws.on('error', () => {
    process.exitCode = 1;
    console.error('Không kết nối được Live hoặc đường truyền bị ngắt.');
  });
  ws.on('close', code => {
    clearTimeout(timeout);
    clearTimeout(closing);
    clearInterval(timer);
    console.log('Đóng WebSocket:', code);
    if (code !== 1000) process.exitCode = 1;
  });
}

/**
 * Chạy đúng bộ chốt đoạn và model chữ của relay trên các khung chép lời thật.
 * Mốc thời gian tính từ lúc mở phiên.
 */
function subtitleProbe() {
  const started = Date.now();
  const at = () => `[+${((Date.now() - started) / 1000).toFixed(1)}s]`;
  const translate = createTranslator({ model: TEXT, language: 'English' });
  const calls = [];
  const engine = subtitles(frame => {
    if (frame.type === 'source' && frame.final) console.log(at(), `GỐC  #${frame.seg}:`, frame.text);
    if (frame.type === 'translated') console.log(at(), `${frame.final ? 'DỊCH' : 'nháp'} #${frame.seg}:`, frame.text);
  }, {
    clock: { now: () => Date.now(), setTimeout, clearTimeout },
    allowance: () => ({ input: Infinity, output: Infinity }),
    failed: () => { process.exitCode = 1; console.error('Model chữ lỗi liên tiếp hoặc không gọi được.'); },
    warn: code => console.error('Cảnh báo:', code),
    async translate(job) {
      const t = Date.now();
      const result = await translate(job);
      calls.push({ ms: Date.now() - t, ...result });
      console.log(at(), `  model chữ ${job.draft ? '(nháp) ' : ''}${Date.now() - t} ms, ${result.input} token vào, ${result.output} token ra`);
      return result;
    },
  });
  const report = () => {
    const minutes = (Date.now() - started) / 60000;
    const sum = key => calls.reduce((n, c) => n + c[key], 0);
    if (!calls.length) {
      process.exitCode = 1;
      console.error('Không có lượt dịch nào: model chép lời không trả chữ, hoặc model chữ không gọi được.');
      return;
    }
    console.log(`Tổng kết: ${calls.length} lượt dịch bằng ${TEXT}, trung bình ${Math.round(sum('ms') / calls.length)} ms mỗi lượt.`);
    console.log(`Token mỗi phút: ${Math.round(sum('input') / minutes)} vào, ${Math.round(sum('output') / minutes)} ra`,
      `(giá mỗi phút đã gồm ${TEXT_TOKENS_PER_MIN.input} vào, ${TEXT_TOKENS_PER_MIN.output} ra; dùng quá nửa thì thôi dịch nháp).`);
  };
  return [engine, report];
}

/** Không có file mẫu: nhờ TTS của ProxyAI đọc một câu tiếng Việt (WAV 24 kHz), lưu vào thư mục tạm. */
async function sample() {
  const res = await fetch(process.env.AI_BASE_URL.replace(/\/+$/, '') + '/audio/speech', {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'google/gemini-3.8-flash-tts', input: SAMPLE, voice: 'Kore', response_format: 'wav' }),
    signal: AbortSignal.timeout(60000), redirect: 'error',
  });
  if (!res.ok) throw new Error();
  const out = require('node:path').join(require('node:os').tmpdir(), 'cabin-probe.wav');
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  console.log('Đã tạo câu mẫu bằng TTS:', SAMPLE);
  return out;
}

main().catch(() => {
  // Không in lỗi gốc: có thể chứa URL hoặc header.
  console.error('Không đọc được mẫu âm thanh hoặc không mở được Live. Kiểm tra file và web/.env.');
  process.exitCode = 1;
});

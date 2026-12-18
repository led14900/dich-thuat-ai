/**
 * Chạy trên máy Airender: node scripts/probe-live.js mau.pcm
 * PCM16 LE mono 16 kHz (hoặc WAV cùng định dạng), gửi tối đa 10 giây.
 * Chỉ dùng mẫu thử không nhạy cảm: khung trả về có cả lời nói.
 */
require('../server/env').loadEnv();
const fs = require('node:fs');
const WebSocket = require('ws');

const MODEL = 'google/gemini-4-live-translate';
const KEY = process.env.AI_API_KEY;
const RATE = 16000;
const FRAME = RATE * 2 * 80 / 1000;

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
      valid = bytes.readUInt16LE(i) === 1 && bytes.readUInt16LE(i + 2) === 1 &&
        bytes.readUInt32LE(i + 4) === RATE && bytes.readUInt16LE(i + 14) === 16;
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
  if (!process.argv[2] || !process.env.AI_BASE_URL || !KEY) {
    console.error('Cần AI_BASE_URL, AI_API_KEY trong web/.env và lệnh: node scripts/probe-live.js mau.pcm');
    process.exitCode = 1;
    return;
  }
  const audio = pcm(process.argv[2])?.subarray(0, RATE * 2 * 10);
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
  for (const { id, kind, usd_per_minute, options } of body.data || body.models || body) {
    print({ id, kind, usd_per_minute, options });
  }

  const ws = new WebSocket(live.replace(/^http/, 'ws'), { headers, handshakeTimeout: 10000 });
  const send = frame => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  let timer, closing, offset = 0;
  const timeout = setTimeout(() => {
    process.exitCode = 1;
    console.error('Quá thời gian dò Live.');
    ws.terminate();
  }, 40000);
  ws.on('open', () => send({
    type: 'setup', model: MODEL, input_modalities: ['audio'], output_modalities: ['audio'],
    translation: { target_language_code: 'en', echo_target_language: false }, session_resumption: true,
  }));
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
    if (frame.type !== 'setup_complete' || timer) return;
    timer = setInterval(() => {
      if (offset < audio.length) {
        send({ type: 'audio', mime_type: `audio/pcm;rate=${RATE}`, data: audio.toString('base64', offset, offset + FRAME) });
        offset += FRAME;
      } else {
        clearInterval(timer);
        console.log('→ media_end');
        send({ type: 'media_end' });
        closing = setTimeout(() => {
          send({ type: 'close' });
          ws.close(1000);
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

main().catch(() => {
  // Không in lỗi gốc: có thể chứa URL hoặc header.
  console.error('Không đọc được mẫu âm thanh hoặc không mở được Live. Kiểm tra file và web/.env.');
  process.exitCode = 1;
});

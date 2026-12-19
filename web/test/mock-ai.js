/**
 * Server giả lập proxy AI (OpenAI compatible) để test end-to-end không tốn tiền.
 * Usage: dịch chat 1000 token vào / 500 ra; gợi ý cách đọc 100 / 50; chép lời theo giây âm thanh; đọc giọng không có usage.
 *   node test/mock-ai.js 4010
 * MOCK_DELAY_MS=3000, MOCK_CHUNK_MS=150 để mỗi lượt gọi chậm lại, xem được trạng thái đang dịch.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const port = Number(process.argv[2]) || 4010;

// "Dịch" bằng từ điển, giữ nguyên markup như model thật.
const DICT = { Contract: 'Hợp đồng', 'The Buyer shall pay': 'Bên Mua thanh toán', within: 'trong vòng', '7 days': '7 ngày',
  'Item one': 'Mục một', 'Item two': 'Mục hai', Item: 'Hạng mục', Qty: 'SL', Steel: 'Thép', Hello: 'Xin chào', world: 'thế giới',
  Second: 'Đoạn', paragraph: 'thứ hai' };
const tr = (t) => Object.entries(DICT).reduce((a, [k, v]) => a.split(k).join(v), t);

// ── Thuyết minh video ──
// Chép lời: mỗi câu 4 từ × 0,35 giây rồi nghỉ 1 giây, phủ hết độ dài file (đo bằng ffprobe).
function transcription(raw, contentType) {
  const boundary = (contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/) || [])[1] || (contentType.match(/boundary=([^;]+)/) || [])[1];
  const parts = raw.toString('latin1').split(`--${boundary}`);
  const fields = {};
  let file = null;
  for (const p of parts) {
    const i = p.indexOf('\r\n\r\n');
    if (i < 0) continue;
    const head = p.slice(0, i);
    const name = (head.match(/name="([^"]*)"/) || [])[1];
    const data = p.slice(i + 4, p.length - 2);
    if (/filename=/.test(head)) file = Buffer.from(data, 'latin1');
    else if (name) fields[name] = data;
  }
  let duration = 10;
  if (file) {
    const f = path.join(os.tmpdir(), `mock-tr-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(f, file);
    try {
      duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) || 10;
    } catch { /* giữ mặc định */ } finally { fs.rmSync(f, { force: true }); }
  }
  const words = [];
  let t = 0.2;
  let k = 0;
  while (t + 4 * 0.35 <= duration) {
    k++;
    ['Hello', 'world', 'number', `${k}.`].forEach((w) => { words.push({ word: w, start: +t.toFixed(2), end: +(t + 0.3).toFixed(2) }); t += 0.35; });
    t += 1;
  }
  const text = words.map(w => w.word).join(' ');
  return { duration, text, language: fields.language || 'en', segments: [{ start: 0, end: duration, text }], words,
    usage: { type: 'duration', seconds: Math.ceil(duration) } };
}

// Giọng đọc: WAV 24 kHz mono, tiếng bíp dài 0,06 giây mỗi ký tự (tối thiểu 0,3 giây).
function speechWav(text) {
  const rate = 24000;
  const n = Math.round(Math.max(0.3, String(text).length * 0.06) * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 6000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// Dòng có chữ DROPONCE bị "bỏ sót" ở lần dịch đầu (thử nhánh dịch lại câu thiếu).
const dropped = new Set();
function videoTranslate(user) {
  const lines = (user.split('Subtitles:\n')[1] || '').split('\n').map(l => l.match(/^(\d+)\. (.*)$/)).filter(Boolean);
  return lines.filter(([, , t]) => {
    if (!t.includes('DROPONCE') || dropped.has(t)) return true;
    dropped.add(t);
    return false;
  }).map(([, n, t]) => `${n}. [vi] ${tr(t)}`).join('\n');
}

// Đếm số lần gọi theo đường dẫn (test kiểm tra thử lại có gọi API lại không): GET /__count
const calls = {};
const enrolled = [];
const spoken = [];
const spokenText = [];
const readingsCalls = [];
http.createServer((req, res) => {
  if (req.url === '/__count') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(calls)); }
  calls[req.url] = (calls[req.url] || 0) + 1;
  const bufs = [];
  req.on('data', c => { bufs.push(c); });
  req.on('end', () => setTimeout(() => {
    const raw = Buffer.concat(bufs);
    const body = req.url.endsWith('/audio/transcriptions') ? '' : raw.toString('utf8');
    if (req.url.endsWith('/audio/transcriptions')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(transcription(raw, req.headers['content-type'] || '')));
    }
    // VieNeu: tạo giọng clone (multipart). Ghi lại tên giọng để test kiểm tra lượt đọc dùng đúng giọng.
    if (req.url.endsWith('/voices') && req.method === 'POST') {
      const name = /name="name"\r\n\r\n([^\r]*)/.exec(raw.toString('latin1'))?.[1] || '';
      enrolled.push(name);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ id: name, name }));
    }
    if (req.url === '/__voices') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ enrolled, spoken, spokenText, readingsCalls })); }
    if (req.url.endsWith('/audio/speech')) {
      let j = null;
      try { j = JSON.parse(body); } catch { /* xử lý dưới */ }
      if (!j || typeof j !== 'object' || typeof j.input !== 'string' || !j.input.trim()) {
        res.statusCode = 400; return res.end(JSON.stringify({ error: { message: 'input required' } }));
      }
      if (j.voice) spoken.push(j.voice);
      if (j.input) spokenText.push(String(j.input));
      // VieNeu xin PCM thô (không header WAV).
      if (j.response_format === 'pcm') { res.setHeader('Content-Type', 'audio/pcm'); return res.end(speechWav(j.input || '').subarray(44)); }
      res.setHeader('Content-Type', 'audio/wav');
      return res.end(speechWav(j.input || ''));
    }
    if (req.url.endsWith('/models')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'google/gemini-3.8-flash' }, { id: 'google/gemini-nano-banana-3' }, { id: 'codex/gpt-6.2-sol' }] }));
    }
    if (req.url.endsWith('/key')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ name: 'mock', balance_usd: 99 }));
    }
    let j;
    try { j = JSON.parse(body || '{}'); } catch {
      // Body không phải JSON: trả 400 như proxy thật, không làm sập server giả lập.
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'invalid JSON body' } }));
    }
    // Gợi ý cách đọc cho giọng VieNeu: "number => nắm bờ" (thêm một từ không có trong câu, worker phải bỏ).
    if (/text-to-speech voice that reads foreign words badly/.test(j.messages?.[0]?.content || '')) {
      readingsCalls.push(String(j.messages?.[1]?.content || ''));
      const out = /number/.test(j.messages?.[1]?.content || '') ? 'number => nắm bờ\nGhost => gâu xờ' : 'none';
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: out }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }));
    }
    // Dịch phụ đề video: trả JSON (không stream), mỗi câu một dòng "N. bản dịch".
    if (/video subtitles/.test(j.messages?.[0]?.content || '')) {
      const out = videoTranslate(j.messages?.[1]?.content || '');
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: out }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 } }));
    }
    const content = j.messages?.[0]?.content;
    const isImage = Array.isArray(content);
    const prompt = isImage ? content[0].text : content;
    let out;
    if (isImage) {
      out = '# Contract\n\nThe Buyer shall pay **30%** within *7 days*.\n\n- Item one\n- Item two\n\n| Item | Qty |\n|---|---|\n| **Steel** | 1200 |';
    } else if (/<section>/.test(prompt)) {
      // Song ngữ: như model thật, chỉ ghi SỐ khối vào <original> (nhánh ghép theo id của lib).
      const src = prompt.split('Text to translate:\n')[1] || '';
      out = [...src.matchAll(/<block id="(\d+)">\n([\s\S]*?)\n<\/block>/g)].map(([, id, p]) =>
        `<section><original>${id}</original><translation>\n${tr(p)}\n</translation></section>`).join('\n');
    } else {
      const src = prompt.split('Text to translate:\n')[1] || '';
      out = `<translation>\n${tr(src)}\n</translation>`;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunks = out.match(/[\s\S]{1,40}/g) || [''];
    const finish = () => {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    };
    // MOCK_CHUNK_MS: gửi từng mẩu cách nhau vài trăm ms như model thật đang stream.
    const gap = Number(process.env.MOCK_CHUNK_MS) || 0;
    let i = 0;
    const write = (c) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c }, finish_reason: null }] })}\n\n`);
    if (!gap) {
      // Không giãn cách: ghi một vòng lặp (đệ quy đồng bộ với văn bản dài sẽ tràn stack).
      for (const c of chunks) write(c);
      finish();
    } else {
      const send = () => {
        if (i >= chunks.length) return finish();
        write(chunks[i++]);
        setTimeout(send, gap);
      };
      send();
    }
  }, Number(process.env.MOCK_DELAY_MS) || 0));
}).listen(port, '127.0.0.1', () => console.log('mock AI on', port));

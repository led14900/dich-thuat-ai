/**
 * Server giả lập proxy AI (OpenAI compatible) để test end-to-end không tốn tiền.
 * Mỗi lượt gọi trả usage cố định: 1000 token vào, 500 token ra.
 *   node test/mock-ai.js 4010
 * MOCK_DELAY_MS=3000, MOCK_CHUNK_MS=150 để mỗi lượt gọi chậm lại, xem được trạng thái đang dịch.
 */
const http = require('http');
const port = Number(process.argv[2]) || 4010;

// "Dịch" bằng từ điển, giữ nguyên markup như model thật.
const DICT = { Contract: 'Hợp đồng', 'The Buyer shall pay': 'Bên Mua thanh toán', within: 'trong vòng', '7 days': '7 ngày',
  'Item one': 'Mục một', 'Item two': 'Mục hai', Item: 'Hạng mục', Qty: 'SL', Steel: 'Thép', Hello: 'Xin chào', world: 'thế giới',
  Second: 'Đoạn', paragraph: 'thứ hai' };
const tr = (t) => Object.entries(DICT).reduce((a, [k, v]) => a.split(k).join(v), t);

http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => setTimeout(() => {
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

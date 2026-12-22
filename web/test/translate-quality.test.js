// Prompt dịch (chuyên ngành, quy ước dịch), đọc thẻ song ngữ, phần dịch chưa trọn, bố cục và nhãn file Word.
const { test, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-tq-'));
// Worker đọc cấu hình AI lúc nạp module; fetch được thay bằng hàm giả trong từng test.
process.env.AI_BASE_URL = 'https://mock.invalid/v1';
process.env.AI_API_KEY = 'test-key';
const { getDb } = require('../server/db');
after(() => {
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const LIB = path.join(__dirname, '..', '..', 'lib');
const tu = require(path.join(LIB, 'providers', 'translate-utils'));
const billing = require('../server/billing');

/** Phản hồi SSE giả: một gói nội dung, finish_reason và usage cố định 100 vào / 50 ra. */
function sse(content, finish = 'stop') {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`
    + `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 50 } })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } });
}

test('prompt dịch: mặc định giữ nguyên bản cũ (desktop); bản web có chuyên ngành, quy ước dịch, gộp dòng lặp', () => {
  const old = tu.buildTranslatePrompt('Hello', 'Vietnamese', 'auto');
  assert.match(old, /Do NOT add phrases like "Note:"/);
  assert.doesNotMatch(old, /Domain:|Keep all numbers/);
  const oldBi = tu.buildBilingualTranslatePrompt('A\n\nB', 'Vietnamese', 'auto');
  assert.match(oldBi, /- Output ONLY the XML elements\./);

  const hint = 'Domain: legal/contract. Use standard legal terminology of the target language; keep defined terms consistent; keep clause numbering.';
  const p = tu.buildTranslatePrompt('Hello', 'Vietnamese', 'auto', { domainHint: hint, conventions: true });
  const lines = p.split('\n');
  assert.strictEqual(lines[1], hint, 'dòng chuyên ngành ngay sau câu mở đầu');
  assert.match(p, /Output only <translation>\.\.\.<\/translation> containing the translation: no notes, no original text\./);
  assert.doesNotMatch(p, /Do NOT add phrases|Output ONLY the pure|Do NOT include the original/);
  assert.match(p, /digits, codes and units exactly as in the source .*; translate month names and spelled-out numbers\./);
  assert.match(p, /write natural Vietnamese in the source's register, not word-for-word/);
  assert.match(p, /In \[IMAGE: …\] translate only the description\./);
  assert.ok(p.endsWith('Text to translate:\nHello'));
  // Bản web ngắn hơn bản cũ cộng phần quy ước: gộp dòng lặp bù một phần.
  assert.ok(p.length - hint.length - 1 < old.length + 420);

  const bi = tu.buildBilingualTranslatePrompt('A\n\nB', 'English', 'auto', { conventions: true });
  assert.match(bi, /<t id="N">translation of block N<\/t>/);
  assert.doesNotMatch(bi, /<section>|<original>/);
  assert.doesNotMatch(bi, /Do NOT add any explanation/);
  assert.match(bi, /write natural English in the source's register/);
  assert.match(bi, /<block id="2">\nB\n<\/block>$/);
});

test('chuyên ngành: mỗi mẫu có một dòng ngắn cho bước dịch; worker gửi kèm cho mọi loại tài liệu', () => {
  const templates = require(path.join(LIB, 'prompt-templates'));
  for (const t of templates) {
    if (t.id === 'default') { assert.strictEqual(t.translateHint, ''); continue; }
    assert.match(t.translateHint, /^Domain: /, t.id);
    const words = t.translateHint.split(/\s+/).length;
    assert.ok(words >= 10 && words <= 20, `${t.id}: ${words} từ`);
  }
  const { translateOptsFor } = require('../worker/index');
  assert.match(translateOptsFor({ template_id: 'legal', kind: 'text' }).domainHint, /legal/);
  assert.strictEqual(translateOptsFor({ template_id: 'default', kind: 'docx' }).domainHint, '');
  assert.strictEqual(translateOptsFor({ template_id: 'khong-co', kind: 'pdf' }).domainHint, '');
  assert.strictEqual(translateOptsFor({ template_id: 'legal' }).conventions, true);
});

test('đọc thẻ song ngữ: bỏ qua thẻ trong code, lấy thẻ đóng cuối trước khối kế tiếp', () => {
  const raw = '<section><original>1</original><translation>\nVí dụ: `<section>Hi</section>` và A </translation> B\n</translation></section>\n'
    + '<section><original>2</original><translation>\nHai\n</translation></section>';
  assert.deepStrictEqual(tu.extractBilingualTranslation(raw, 'Example\n\nTwo'), [
    { original: 'Example', translation: 'Ví dụ: `<section>Hi</section>` và A  B' },
    { original: 'Two', translation: 'Hai' },
  ]);
  // Khối code trong bản dịch chứa cả thẻ giao thức: giữ nguyên, không tách thành khối mới.
  const code = '```html\n<section><original>9</original><translation>x</translation></section>\n```';
  const raw2 = `<section><original>1</original><translation>\n${code}\n</translation></section>\n`
    + '<section><original>2</original><translation>Hai</translation></section>';
  const r2 = tu.extractBilingualTranslation(raw2, '```html\n<x>\n```\n\nTwo');
  assert.strictEqual(r2[0].translation, code);
  assert.strictEqual(r2[1].translation, 'Hai');
  // Rào code chưa đóng ở khối 1 không nuốt các khối sau.
  const raw3 = '<section><original>1</original><translation>\n```js\ncode\n</translation></section>\n'
    + '<section><original>2</original><translation>\nHai\n</translation></section>\n'
    + '<section><original>3</original><translation>\n```\nBa\n</translation></section>';
  assert.deepStrictEqual(tu.extractBilingualTranslation(raw3, 'a\n\nb\n\nc').map(s => s.translation), ['```js\ncode', 'Hai', '```\nBa']);
  // Bản dịch thường: thẻ trong code của tài liệu không phải thẻ bọc phản hồi.
  assert.strictEqual(tu.extractTranslation('Use `<translation>hi</translation>` then write bye', ''),
    'Use `<translation>hi</translation>` then write bye');
  assert.strictEqual(tu.extractTranslation('<translation>A `</translation>` B</translation>', ''), 'A `</translation>` B');
});

test('provider song ngữ: đếm khối bị bỏ sót; truyền tuỳ chọn prompt', async () => {
  const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
  const p = new OpenAICompatibleProvider('https://x/v1', 'k', 'm');
  const realFetch = global.fetch;
  let body;
  try {
    global.fetch = async (url, init) => {
      body = JSON.parse(init.body);
      return sse('<section><original>1</original><translation>Một</translation></section>');
    };
    const r = await p.translateTextStream('Alpha\n\nBeta\n\nGamma', 'Vietnamese', 'auto', true, null,
      { domainHint: 'Domain: medical.', conventions: true });
    assert.strictEqual(r.missingBlocks, 2);
    assert.match(body.messages[0].content, /^You are a professional translator\.[^\n]*\nDomain: medical\.\n/);
  } finally {
    global.fetch = realFetch;
  }
});

function mkJob(kind, mode, sources, extra = {}) {
  const d = getDb();
  const u = billing.upsertUserOnLogin({ email: `tq${Math.random().toString(36).slice(2)}@gmail.com` });
  d.prepare('UPDATE users SET balance_micro = 50000000 WHERE id = ?').run(u.id);
  const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
      input_price_per_m, output_price_per_m, units_total, status)
    VALUES (?, ?, 'a.txt', 'google/t', ?, 'auto', ?, ?, 1, 1, ?, 'running')`)
    .run(u.id, kind, extra.target || 'Vietnamese', mode, extra.template || 'default', sources.length).lastInsertRowid);
  sources.forEach((t, i) => d.prepare("INSERT INTO job_units(job_id, idx, status, source_text) VALUES (?, ?, 'pending', ?)").run(id, i, t));
  return { id, userId: u.id };
}

test('worker song ngữ: khối bị bỏ sót thì phần chưa xong, không trừ tiền lúc này; Dịch tiếp chỉ dịch khối thiếu và tính cả token cũ', async () => {
  const { runJob } = require('../worker/index');
  const { resumeJob } = require('../server/resume');
  const d = getDb();
  const { id, userId } = mkJob('text', 'bilingual', ['Alpha\n\nBeta\n\n---'], { template: 'legal' });
  const bal0 = d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId).balance_micro;
  const realFetch = global.fetch;
  const prompts = [];
  try {
    global.fetch = async (url, init) => {
      const prompt = JSON.parse(init.body).messages[0].content;
      prompts.push(prompt);
      if (prompts.length === 1) return sse('<section><original>1</original><translation>Một</translation></section>');
      return sse('<section><original>1</original><translation>Hai</translation></section>');
    };
    await runJob(d.prepare('SELECT * FROM jobs WHERE id = ?').get(id));
    let u = d.prepare('SELECT * FROM job_units WHERE job_id = ?').get(id);
    assert.strictEqual(u.status, 'failed');
    assert.match(u.error, /chưa đủ \(thiếu 1\/3 đoạn\)/);
    assert.strictEqual(u.cost_micro, 0);
    assert.deepStrictEqual(JSON.parse(u.extract_usage), { inputTokens: 100, outputTokens: 50 });
    // Khối "---" không có chữ: dùng nguyên văn, không tính là thiếu.
    assert.deepStrictEqual(JSON.parse(u.sections_json).map(s => s.translation), ['Một', '', '---']);
    assert.match(prompts[0], /\nDomain: legal\/contract\./);
    let job = d.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    assert.strictEqual(job.status, 'failed');
    assert.strictEqual(d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId).balance_micro, bal0);

    assert.strictEqual(resumeJob(id), null);
    await runJob(d.prepare('SELECT * FROM jobs WHERE id = ?').get(id));
    // Lượt sau chỉ gửi khối thiếu.
    assert.match(prompts[1], /<block id="1">\nBeta\n<\/block>$/);
    assert.doesNotMatch(prompts[1], /Alpha/);
    u = d.prepare('SELECT * FROM job_units WHERE job_id = ?').get(id);
    assert.strictEqual(u.status, 'done');
    assert.deepStrictEqual(JSON.parse(u.sections_json).map(s => s.translation), ['Một', 'Hai', '---']);
    // Hai lượt gọi: 200 token vào, 100 token ra, giá 1 USD/1M token.
    assert.strictEqual(u.input_tokens, 200);
    assert.strictEqual(u.output_tokens, 100);
    assert.strictEqual(u.cost_micro, 300);
    job = d.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    assert.strictEqual(job.status, 'done');
    assert.strictEqual(d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId).balance_micro, bal0 - 300);
  } finally {
    global.fetch = realFetch;
  }
});

test('worker: phản hồi bị cắt (bản dịch thường) hay đọc ảnh bị cắt thì phần chưa xong; không đem cảnh báo đi dịch', async () => {
  const { translateUnit } = require('../worker/index');
  const d = getDb();
  const trunc = 'cảnh báo';
  const provider = {
    processImageStream: async () => ({ text: 'Nửa trang\n\n> ⚠️ thiếu', truncationWarning: trunc, usageStats: { inputTokens: 10, outputTokens: 5 } }),
    translateTextStream: async () => ({ text: 'Bản dịch\n\n> ⚠️ thiếu', truncationWarning: trunc, usageStats: { inputTokens: 7, outputTokens: 3 } }),
  };
  const { id: tid } = mkJob('text', 'clean', ['Hello']);
  const tjob = d.prepare('SELECT * FROM jobs WHERE id = ?').get(tid);
  await assert.rejects(translateUnit(tjob, { idx: 0, source_text: 'Hello' }, provider, null, os.tmpdir()),
    e => e.code === 'INCOMPLETE' && /chưa trọn/.test(e.message) && e.usage.inputTokens === 7);

  const { id: iid } = mkJob('image', 'clean', [null]);
  const ijob = d.prepare('SELECT * FROM jobs WHERE id = ?').get(iid);
  d.prepare("UPDATE job_units SET status = 'running' WHERE job_id = ?").run(iid);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-'));
  const src = path.join(dir, 'source.png');
  fs.writeFileSync(src, 'không phải ảnh');
  await assert.rejects(translateUnit(ijob, { idx: 0, source_text: null }, provider, src, dir),
    e => e.code === 'INCOMPLETE' && /đọc ảnh này chưa trọn/.test(e.message));
  // Bản trích xuất thiếu không được lưu làm nguồn dịch.
  assert.strictEqual(d.prepare('SELECT source_text FROM job_units WHERE job_id = ?').get(iid).source_text, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('file Word: tài liệu chữ nối liền, không chân trang theo phần; nhãn theo ngôn ngữ đích; desktop giữ mặc định', async () => {
  const DocxGenerator = require(path.join(LIB, 'docx-generator'));
  const JSZip = require('jszip');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-docx-'));
  const pages = [
    { page: 1, markdown: 'One\n\n![logo](a.png)' },
    { page: 2, error: 'x' },
    { page: 3, skipped: true },
  ];
  const read = async (file) => {
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const footers = Object.keys(zip.files).filter(f => /^word\/footer\d+\.xml$/.test(f));
    const doc = await zip.file('word/document.xml').async('string');
    const foot = (await Promise.all(footers.map(f => zip.file(f).async('string')))).join('');
    return { doc, foot, footers };
  };
  try {
    const web = path.join(dir, 'web.docx');
    const L = DocxGenerator.outputLabels('English');
    await new DocxGenerator({ translateMode: 'clean', translateLanguage: 'English', labelLanguage: 'English', unitLabel: L.part, continuous: true })
      .generate(pages, web);
    const w = await read(web);
    assert.strictEqual((w.doc.match(/w:val="nextPage"/g) || []).length, 0);
    assert.ok((w.doc.match(/w:val="continuous"/g) || []).length >= 2);
    assert.strictEqual(w.footers.length, 1, 'một chân trang chung');
    assert.doesNotMatch(w.foot, /gốc|Source part/);
    assert.match(w.foot, /Word page/);
    assert.match(w.doc, /\[Image: logo\]/);
    assert.match(w.doc, /\[Part 2 — error: x\]/);
    assert.match(w.doc, /\[Part 3 — skipped\]/);

    const vi = path.join(dir, 'vi.docx');
    await new DocxGenerator({ translateMode: 'clean', translateLanguage: 'Vietnamese', labelLanguage: 'Vietnamese', unitLabel: 'Phần', continuous: true })
      .generate(pages, vi);
    const v = await read(vi);
    assert.match(v.doc, /\[Hình ảnh: logo\]/);
    assert.match(v.doc, /\[Phần 2 — lỗi: x\]/);

    // App desktop (không truyền tuỳ chọn mới): ngắt trang theo trang gốc, chân trang "Trang gốc N", nhãn tiếng Việt.
    const desk = path.join(dir, 'desk.docx');
    await new DocxGenerator({ translateMode: 'clean', translateLanguage: 'English' }).generate(pages, desk);
    const k = await read(desk);
    assert.strictEqual((k.doc.match(/w:val="nextPage"/g) || []).length, 2);
    assert.strictEqual(k.footers.length, 3);
    assert.match(k.foot, /Trang gốc 1/);
    assert.match(k.doc, /\[Hình ảnh: logo\]/);
    assert.strictEqual(DocxGenerator.outputLabels('English').blankPage, '[Blank page]');
    assert.strictEqual(DocxGenerator.outputLabels('Vietnamese').blankPage, '[Trang trắng]');
    assert.strictEqual(DocxGenerator.outputLabels().blankPage, '[Trang trắng]');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('worker: trang trắng hiện theo ngôn ngữ đích', async () => {
  const { translateUnit } = require('../worker/index');
  const d = getDb();
  const { id } = mkJob('pdf', 'clean', ['[BLANK PAGE]'], { target: 'English' });
  const r = await translateUnit(d.prepare('SELECT * FROM jobs WHERE id = ?').get(id), { idx: 0, source_text: '[BLANK PAGE]' }, {}, null, os.tmpdir());
  assert.strictEqual(r.markdown, '[Blank page]');
});

test('song ngữ, thẻ ngắn <t id>: ghép theo số khối, chữ có thẻ </t> và khối bị cắt; không gửi khối code/công thức', () => {
  const src = '# A\n\n```js\nx()\n```\n\nB\n\n$$x = 1$$\n\n$$y = \\text{speed}$$\n\nC';
  const prompt = tu.buildBilingualTranslatePrompt(src, 'Vietnamese', 'auto', { conventions: true });
  assert.deepStrictEqual([...prompt.matchAll(/<block id="(\d+)">/g)].map(m => m[1]), ['1', '3', '5', '6'], 'số khối không đổi');
  // App desktop vẫn gửi đủ khối và dùng thẻ cũ.
  const old = tu.buildBilingualTranslatePrompt(src, 'Vietnamese');
  assert.strictEqual([...old.matchAll(/<block id="(\d+)">/g)].length, 6);
  assert.match(old, /<section>/);

  const raw = '<t id="3">Bê `</t>` và </t> x</t>\n<t id="1"># Á</t>\n<t id="5">$$y = \\text{tốc độ}$$</t>\n<t id="6">Xê dở</';
  assert.deepStrictEqual(tu.extractBilingualTranslation(raw, src).map(s => s.translation),
    ['# Á', '```js\nx()\n```', 'Bê `</t>` và </t> x', '$$x = 1$$', '$$y = \\text{tốc độ}$$', 'Xê dở']);
  // Phản hồi kiểu cũ mà tài liệu có chữ "<t id=" bên trong: vẫn đọc theo thẻ cũ.
  const legacy = '<section><original>1</original><translation>Thẻ <t id="1"> là gì</translation></section>'
    + '<section><original>2</original><translation>Hai</translation></section>';
  assert.deepStrictEqual(tu.extractBilingualTranslation(legacy, 'a\n\nb').map(s => s.translation), ['Thẻ <t id="1"> là gì', 'Hai']);
});

test('xem trước lúc đang dịch: đọc được thẻ ngắn đang trả dở', async () => {
  const { parseLive } = await import('../components/liveText.js');
  assert.deepStrictEqual(parseLive('<t id="1">Một</t>\n<t id="2">Hai d</', 'translate').sections, [
    { original: '', translation: 'Một', done: true }, { original: '', translation: 'Hai d', done: false }]);
  assert.deepStrictEqual(parseLive('<t id="1">Một</t>\n<t id="2', 'translate').sections.map(s => s.translation), ['Một']);
});

test('worker song ngữ: phần chỉ có code thì chép nguyên văn, không gọi AI', async () => {
  const { translateUnit } = require('../worker/index');
  const code = '```\na = 1\n```\n\n$$x^2$$';
  const j = mkJob('text', 'bilingual', [code]);
  const d = getDb();
  const job = d.prepare('SELECT * FROM jobs WHERE id = ?').get(j.id);
  const unit = d.prepare('SELECT * FROM job_units WHERE job_id = ?').get(j.id);
  const provider = { translateTextStream() { throw new Error('không được gọi AI'); } };
  const r = await translateUnit(job, unit, provider, null, null, {});
  assert.deepStrictEqual(r.sections.map(s => s.translation), ['```\na = 1\n```', '$$x^2$$']);
});

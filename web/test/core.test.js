const { test, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// ../lib cần thư viện docx nằm trong web/node_modules (giống worker).
process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-test-'));
const { getDb } = require('../server/db');
// Dọn thư mục dữ liệu tạm sau khi chạy (đóng database trước: Windows không xoá được file đang mở).
after(() => {
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const billing = require('../server/billing');
const { chunkMarkdown } = require('../server/ingest');
const { buildMarkdown } = require('../server/markdown-export');
const { stripStrayMarkdown } = require('../../lib/docx-generator');

test('chi phí = token thật × giá thật, làm tròn lên micro', () => {
  // 1000 vào × $0.5/M + 500 ra × $3/M = $0.002 = 2000 micro
  assert.strictEqual(billing.costMicro(1000, 500, 0.5, 3), 2000);
  assert.strictEqual(billing.costMicro(1, 0, 0.3, 0), 1); // 0,3 micro → 1
});

test('tặng credit khi đăng ký đúng một lần', () => {
  const u1 = billing.upsertUserOnLogin({ email: 'A@gmail.com', name: 'A' });
  const u2 = billing.upsertUserOnLogin({ email: 'a@gmail.com', name: 'A' });
  assert.strictEqual(u1.id, u2.id);
  assert.strictEqual(u2.balance_micro, 5_000_000); // quà đăng ký mặc định 5 credit
});

test('admin không trừ quá số dư', () => {
  const u = billing.getUserByEmail('a@gmail.com');
  assert.throws(() => billing.adminAdjust(u.id, -10_000_000, 'x', 'admin'), /Số dư không đủ/);
  assert.strictEqual(billing.adminAdjust(u.id, 1_000_000, 'nạp', 'admin'), 6_000_000);
});

test('nạp tự động không cộng trùng mã giao dịch', () => {
  const u = billing.getUserByEmail('a@gmail.com');
  assert.strictEqual(billing.topup(u.id, 100, 'BANK123'), true);
  assert.strictEqual(billing.topup(u.id, 100, 'BANK123'), false);
});

test('không bật được model giá 0', () => {
  assert.throws(() => billing.saveModel({ id: 'google/x', label: 'x', input_price_per_m: 0, output_price_per_m: 1, enabled: 1 }), /giá/);
});

test('chargeUnit trừ đúng theo giá chốt của job', () => {
  const u = billing.getUserByEmail('a@gmail.com');
  const d = getDb();
  const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, units_total)
    VALUES (?, 'text', 'google/x', 'Vietnamese', 1, 2, 1)`).run(u.id).lastInsertRowid);
  d.prepare("INSERT INTO job_units(job_id, idx, status) VALUES (?, 0, 'running')").run(id);
  const before = billing.getUserByEmail('a@gmail.com').balance_micro;
  const r = billing.chargeUnit(id, 0, { inputTokens: 1000, outputTokens: 1000 }, { markdown: 'x' });
  assert.strictEqual(r.cost, 3000);
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before - 3000);
  // Gọi lặp cho cùng trang (đã xong): không trừ tiền lần hai, không đếm thêm trang.
  const again = billing.chargeUnit(id, 0, { inputTokens: 1000, outputTokens: 1000 }, { error: 'x' });
  assert.strictEqual(again.cost, 0);
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before - 3000);
  const job = d.prepare('SELECT units_done, cost_micro FROM jobs WHERE id = ?').get(id);
  assert.deepStrictEqual([job.units_done, job.cost_micro], [1, 3000]);
  assert.strictEqual(d.prepare('SELECT status FROM job_units WHERE job_id = ?').get(id).status, 'done');
});

test('chi phí không thu thừa vì sai số dấu phẩy động', () => {
  assert.strictEqual(billing.costMicro(100, 0, 0.07, 0), 7);
  assert.strictEqual(billing.costMicro(0, 3, 0, 0.1), 1); // 0,3 micro vẫn làm tròn lên 1
  assert.strictEqual(billing.costMicro(1000, 1000, 0.3, 2.5), 2800);
});

test('tài khoản âm vẫn được cộng credit từng phần; không bật model giá vô cực', () => {
  const u = billing.upsertUserOnLogin({ email: 'am@gmail.com' });
  const d = getDb();
  d.prepare('UPDATE users SET balance_micro = -2000000 WHERE id = ?').run(u.id);
  assert.strictEqual(billing.adminAdjust(u.id, 1_000_000, 'trả dần', 'admin'), -1_000_000);
  assert.throws(() => billing.adminAdjust(u.id, -1, 'x', 'admin'), /Số dư không đủ/);
  assert.throws(() => billing.saveModel({ id: 'google/inf', input_price_per_m: Infinity, output_price_per_m: 1 }), /Giá không hợp lệ/);
});

test('cắt văn bản theo đoạn, không mất chữ', () => {
  const text = Array.from({ length: 50 }, (_, i) => `Đoạn ${i} ` + 'x'.repeat(200)).join('\n\n');
  const chunks = chunkMarkdown(text, 1000);
  assert.ok(chunks.length > 5);
  assert.ok(chunks.every(c => c.length <= 1000));
  assert.strictEqual(chunks.join('\n\n'), text);
});

test('file Word không còn ký tự Markdown lẻ', () => {
  assert.strictEqual(stripStrayMarkdown('**Điều 3'), 'Điều 3');
  assert.strictEqual(stripStrayMarkdown('## Tiêu đề'), 'Tiêu đề');
  assert.strictEqual(stripStrayMarkdown('file_name_version'), 'file_name_version');
  assert.strictEqual(stripStrayMarkdown('5 * 3 = 15'), '5 * 3 = 15');
});

test('file .md giữ markup chuẩn, không có mũi tên xem trước', () => {
  const sections = [{ original: '# Title', translation: '# Tiêu đề' }, { original: 'A | B', translation: 'C' }];
  const unit = { idx: 0, status: 'done', markdown: 'x', sections_json: JSON.stringify(sections) };
  const bi = buildMarkdown([unit], { kind: 'pdf', mode: 'bilingual', target_lang: 'Vietnamese' });
  assert.strictEqual(bi, '# Title\n\n# Tiêu đề\n\nA | B\n\nC\n');
  const two = buildMarkdown([unit], { kind: 'pdf', mode: 'two-column', target_lang: 'Vietnamese' });
  assert.match(two, /\| A \\\| B \| C \|/);
  assert.doesNotMatch(bi + two, /→/);
});

test('SePay: cộng đúng credit, không cộng trùng, giữ giao dịch không khớp', () => {
  process.env.SEPAY_WEBHOOK_KEY = 'k123';
  const pay = require('../server/payments');
  const u = billing.getUserByEmail('a@gmail.com');
  const code = pay.paymentCode(u.id);
  assert.strictEqual(code, `DICH${String(u.id).padStart(6, '0')}`);
  assert.strictEqual(pay.checkWebhookAuth('Apikey k123'), true);
  assert.strictEqual(pay.checkWebhookAuth('Apikey sai'), false);

  const before = billing.getUserByEmail('a@gmail.com').balance_micro;
  // Chưa khai báo số tài khoản nhận trên máy chủ: không tự cộng.
  assert.strictEqual(pay.handleSepayWebhook({ id: 9000, transferType: 'in', transferAmount: 15000, content: code, accountNumber: '111' }).status, 'unmatched');
  process.env.SEPAY_ACCOUNT_NUMBER = '111';
  const body = { id: 9001, gateway: 'MBBank', transferType: 'in', transferAmount: 15000,
    content: `MBVCB.123 ${code.toLowerCase()} chuyen tien`, accountNumber: '111' };
  assert.strictEqual(pay.handleSepayWebhook(body).status, 'matched');
  assert.strictEqual(pay.handleSepayWebhook(body).status, 'duplicate');
  // 15.000đ / 1.500đ = 10 credit
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before + 10_000_000);
  delete process.env.SEPAY_ACCOUNT_NUMBER;

  assert.strictEqual(pay.handleSepayWebhook({ id: 9002, transferType: 'out', transferAmount: 5 }).status, 'ignored');
  assert.strictEqual(pay.handleSepayWebhook({ id: 9003, transferType: 'in', transferAmount: 3000, content: 'khong co ma' }).status, 'unmatched');
  const p = getDb().prepare("SELECT id FROM payments WHERE sepay_id = '9003'").get();
  assert.strictEqual(pay.assignPayment(p.id, 'a@gmail.com', 'admin'), 2_000_000);
  assert.throws(() => pay.assignPayment(p.id, 'a@gmail.com', 'admin'), /đã được cộng/);
});

test('SePay: không cộng khi thiếu chiều giao dịch, sai/thiếu tài khoản nhận; đọc mã nạp chặt', () => {
  const pay = require('../server/payments');
  const u = billing.getUserByEmail('a@gmail.com');
  const code = pay.paymentCode(u.id);
  const before = billing.getUserByEmail('a@gmail.com').balance_micro;
  // Thiếu transferType: không coi là tiền vào.
  assert.strictEqual(pay.handleSepayWebhook({ id: 9101, transferAmount: 30000, content: code }).status, 'ignored');
  process.env.SEPAY_ACCOUNT_NUMBER = '0123';
  try {
    assert.strictEqual(pay.handleSepayWebhook({ id: 9102, transferType: 'in', transferAmount: 30000, content: code, accountNumber: '999' }).status, 'ignored');
    // Thiếu số tài khoản nhận: không tự cộng, chờ admin đối soát.
    assert.strictEqual(pay.handleSepayWebhook({ id: 9103, transferType: 'in', transferAmount: 30000, content: code }).status, 'unmatched');
    assert.strictEqual(pay.handleSepayWebhook({ id: 9104, transferType: 'in', transferAmount: 30000, content: code, accountNumber: '0123' }).status, 'matched');
  } finally {
    delete process.env.SEPAY_ACCOUNT_NUMBER;
  }
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before + 20_000_000);
  // Giao dịch sai tài khoản (ignored) không gán được.
  const ign = getDb().prepare("SELECT id FROM payments WHERE sepay_id = '9102'").get();
  assert.throws(() => pay.assignPayment(ign.id, 'a@gmail.com', 'admin'), /chưa khớp mã/);

  assert.strictEqual(pay.parseUserId('CK DICH000012 cam on'), 12);
  assert.strictEqual(pay.parseUserId('dich 000012'), 12);
  assert.strictEqual(pay.parseUserId('DICH1000000'), 1000000);  // mã khách 7 chữ số
  assert.strictEqual(pay.parseUserId('DICH0000123'), null);     // 7 số có số 0 đầu: không phải mã hợp lệ
  assert.strictEqual(pay.parseUserId('XDICH000012'), null);     // dính chữ phía trước
  assert.strictEqual(pay.parseUserId('DICH000012', 'DICH000013'), null); // hai mã khác nhau: để admin gán
  assert.strictEqual(pay.parseUserId('DICH000012', 'ck DICH000012'), 12);
  assert.strictEqual(pay.parseUserId('MBVCB.123.GIAO DICH 000012'), null); // diễn giải ngân hàng, không phải mã nạp
});

test('máy chủ xoá file gốc khi xong, xoá bản dịch khi lưu về trình duyệt hoặc quá hạn', () => {
  const { deleteSource, purgeJob, sweep } = require('../server/retention');
  const { jobDir } = require('../server/db');
  const u = billing.getUserByEmail('a@gmail.com');
  const d = getDb();
  const mk = (status, finishedAgo) => {
    const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, status, model_id, target_lang, input_price_per_m, output_price_per_m, units_total, finished_at)
      VALUES (?, 'pdf', ?, 'google/x', 'Vietnamese', 1, 2, 1, datetime('now', ?))`).run(u.id, status, finishedAgo).lastInsertRowid);
    d.prepare("INSERT INTO job_units(job_id, idx, status, source_text, markdown) VALUES (?, 0, 'done', 'gốc', 'dịch')").run(id);
    fs.mkdirSync(jobDir(id), { recursive: true });
    fs.writeFileSync(path.join(jobDir(id), 'source.pdf'), 'x');
    fs.writeFileSync(path.join(jobDir(id), 'ban-dich.docx'), 'y');
    return id;
  };

  const a = mk('done', '-1 minutes');
  deleteSource(a);
  assert.ok(!fs.existsSync(path.join(jobDir(a), 'source.pdf')));
  assert.ok(fs.existsSync(path.join(jobDir(a), 'ban-dich.docx')), 'bản dịch còn chờ trình duyệt tải');
  assert.strictEqual(d.prepare('SELECT source_text FROM job_units WHERE job_id = ?').get(a).source_text, null);

  purgeJob(a);
  assert.ok(!fs.existsSync(jobDir(a)));
  const unit = d.prepare('SELECT markdown, sections_json FROM job_units WHERE job_id = ?').get(a);
  assert.strictEqual(unit.markdown, null);
  assert.ok(d.prepare('SELECT content_purged_at FROM jobs WHERE id = ?').get(a).content_purged_at);

  // Job đã được đưa lại hàng đợi (Dịch tiếp) thì không xoá được.
  const q = mk('queued', '-30 hours');
  assert.strictEqual(purgeJob(q), false);
  assert.ok(fs.existsSync(path.join(jobDir(q), 'source.pdf')));
  assert.strictEqual(d.prepare('SELECT markdown FROM job_units WHERE job_id = ?').get(q).markdown, 'dịch');

  const fresh = mk('out_of_credit', '-1 hours');   // còn trong hạn 24 giờ: giữ để dịch tiếp
  const stale = mk('done', '-30 hours');           // quá hạn: xoá
  sweep();
  assert.ok(fs.existsSync(path.join(jobDir(fresh), 'source.pdf')));
  assert.ok(!fs.existsSync(jobDir(stale)));
  assert.strictEqual(d.prepare('SELECT markdown FROM job_units WHERE job_id = ?').get(stale).markdown, null);
});

test('công thức LaTeX: nhận $…$/$$…$$, không nhầm tiền đô, Word ra phương trình thật', async () => {
  const { parseMarkdown } = require('../../lib/markdown-parser');
  const p = parseMarkdown('Ta có $E=mc^2$ và **$x_1$**, giá $5 và $10');
  const runs = p[0].runs;
  assert.deepEqual(runs.filter(r => r.math).map(r => r.text), ['E=mc^2', 'x_1']);
  assert.ok(runs.find(r => r.math && r.text === 'x_1').bold);
  assert.ok(runs.some(r => !r.math && r.text.includes('$5 và $10')));
  assert.deepEqual(parseMarkdown('$$\n\\frac{a}{b}\n$$'), [{ type: 'math', latex: '\\frac{a}{b}' }]);
  const { latexToOmml } = require('../../lib/docx-math');
  assert.match(latexToOmml('\\frac{a}{b}'), /<m:f>/);
  assert.equal(latexToOmml('\\khongcolenhnay{x}'), null);
  assert.match(latexToOmml('a < b \\& c'), /a&lt;b&amp;c/); // từng làm hỏng file Word
});

test('cắt đoạn rất dài: không chunk nào vượt max, không mất chữ, không tách đôi emoji', () => {
  const long = 'x'.repeat(2500);
  const chunks = chunkMarkdown(long, 1000);
  assert.ok(chunks.every(c => c.length <= 1000));
  assert.strictEqual(chunks.join(''), long);
  const emoji = '😀'.repeat(800); // 1600 đơn vị UTF-16
  const e = chunkMarkdown(emoji, 999);
  assert.ok(e.every(c => c.length <= 999 && !/[\ud800-\udbff]$/.test(c)));
  assert.strictEqual(e.join(''), emoji);
  const sentences = Array.from({ length: 100 }, (_, i) => `Câu số ${i} khá dài một chút.`).join(' ');
  const s = chunkMarkdown(sentences, 500);
  assert.ok(s.every(c => c.length <= 500 && c.endsWith('.')));
});

test('file Word thật (cả 3 chế độ) không còn ký tự Markdown', async () => {
  const DocxGenerator = require('../../lib/docx-generator');
  const JSZip = require('jszip');
  const md = '# Hợp đồng\n\nBên Mua trả **30%** trong *7 ngày*, xem [điều 3](https://x.vn).\n\n- Mục một\n- Mục hai\n\n| Hạng mục | SL |\n|---|---|\n| **Thép** | 1200 |';
  const sections = [{ original: '# Contract', translation: '# Hợp đồng' }, { original: 'Pay **30%**', translation: 'Trả **30%**' }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-test-'));
  for (const mode of ['clean', 'bilingual', 'two-column']) {
    const out = path.join(dir, `${mode}.docx`);
    await new DocxGenerator({ translateMode: mode, translateLanguage: 'Vietnamese', outputFont: 'Times New Roman', outputFontSize: 12, pageSize: 'A4' })
      .generate([{ page: 1, markdown: md, bilingualSections: mode === 'clean' ? undefined : sections }], out);
    const xml = await (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string');
    const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('\n');
    assert.ok(text.includes('Hợp đồng'), mode);
    assert.doesNotMatch(text, /\*\*|^#+\s|\]\(|^\|.*\|$|^\s*[-*]\s/m, `${mode}: còn Markdown`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bảng Markdown: giữ ô cuối khi thiếu |, giữ hàng "-", nhận bảng không có | đầu dòng', () => {
  const { parseMarkdown } = require('../../lib/markdown-parser');
  const t1 = parseMarkdown('| Mã | Giá\n|---|---\n| A | 1\n| - | - |')[0];
  assert.strictEqual(t1.type, 'table');
  assert.deepEqual(t1.rows.map(r => r.map(c => c.text)), [['Mã', 'Giá'], ['A', '1'], ['-', '-']]);
  const t2 = parseMarkdown('A | B\n--- | ---\n1 | 2')[0];
  assert.deepEqual(t2.rows.map(r => r.map(c => c.text)), [['A', 'B'], ['1', '2']]);
});

test('inline Markdown: dấu nhân không thành chữ nghiêng, liên kết/gạch ngang/trích dẫn không lọt ký tự', () => {
  const { parseMarkdown, parseInline } = require('../../lib/markdown-parser');
  assert.deepEqual(parseInline('2 * 3 = 6 và 4 * 5 = 20').map(r => r.text), ['2 * 3 = 6 và 4 * 5 = 20']);
  const runs = parseInline('Xem [trang](https://x.com/a_b) ~~cũ~~ ![logo](a.png)');
  const text = runs.map(r => r.text).join('');
  assert.strictEqual(text, 'Xem trang (https://x.com/a_b) cũ [Hình ảnh: logo]');
  assert.ok(runs.find(r => r.text === 'cũ').strike);
  const q = parseMarkdown('> ⚠️ **Cảnh báo**\r\n')[0];
  assert.strictEqual(q.type, 'paragraph');
  assert.strictEqual(q.runs.map(r => r.text).join(''), '⚠️ Cảnh báo');
  assert.strictEqual(stripStrayMarkdown('a__b 2**3'), 'a__b 2**3');
});

test('file Word: code nhiều dòng có ngắt dòng, không lọt ký tự Markdown, cột 2 cột vừa khổ giấy', async () => {
  const DocxGenerator = require('../../lib/docx-generator');
  const { reconstructBilingualSections } = DocxGenerator;
  // JSZip (đi kèm thư viện docx) thay cho lệnh unzip: chạy được cả trên Windows và image Docker tối giản.
  const JSZip = require('jszip');
  const md = '```\nline1\nline2\n```\n\n> ⚠️ **Lưu ý**\n\n- [link](https://a.b) ~~x~~ $x^2$\n\n| A | B\n|---|---\n| 1 | 2';
  for (const mode of ['clean', 'bilingual', 'two-column']) {
    const out = path.join(process.env.DATA_DIR, `t-${mode}.docx`);
    await new DocxGenerator({ translateMode: mode, translateLanguage: 'Tiếng Việt' }).generate([
      { page: 1, markdown: md, bilingualSections: [{ original: md, translation: '- `__init__` mục' }] },
      { page: 2, markdown: 'y', bilingualSections: [{ original: 'y', translation: 'z' }] },
    ], out);
    const xml = await (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string');
    const texts = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]);
    assert.ok(xml.includes('<w:br/>'), `${mode}: code block mất xuống dòng`);
    assert.ok(!texts.some(t => /\*\*|~~|\]\(|^> |\n/.test(t)), `${mode}: lọt Markdown: ${texts.join('|')}`);
    assert.match(xml, /<m:oMath/);
    // Công thức không bị bọc trong thẻ <undefined>: LibreOffice, Google Docs, WPS bỏ qua cả công thức.
    assert.ok(!/<\/?undefined[\s>]/.test(xml), `${mode}: thẻ <undefined> quanh công thức`);
    if (mode === 'two-column') {
      assert.strictEqual((xml.match(/Mẹo: rê chuột/g) || []).length, 1, 'mẹo chỉ in một lần');
      assert.ok(!xml.includes('w:w="4680"'), 'cột 2 cột rộng hơn vùng in A4');
    }
    if (mode === 'bilingual') assert.ok(texts.includes('__init__'), 'code trong bản dịch bị sửa');
  }
  // Đoạn gốc chỉ toàn chữ đậm không bị nhận nhầm là bản dịch.
  assert.deepEqual(reconstructBilingualSections('**Tiêu đề**\n\n*Title*\n\nA\n\n***B đậm***'), [
    { original: '**Tiêu đề**', translation: 'Title' },
    { original: 'A', translation: '**B đậm**' },
  ]);
});

test('tách bản dịch: không vứt chữ quanh khối code, giữ khối song ngữ bị cắt', () => {
  const u = require('../../lib/providers/translate-utils');
  const raw = 'Đầu\n\n```js\ncode\n```\n\nCuối';
  assert.strictEqual(u.extractTranslation(raw, 'X'), raw);
  assert.strictEqual(u.extractTranslation('<Translation>dở dang', 'X'), 'dở dang');
  assert.strictEqual(u.extractTranslation('```markdown\n# A\n```', 'X'), '# A');
  const secs = u.extractBilingualTranslation(
    '<section><original>A</original><translation>a</translation></section>\n<original>B</original><translation>b</translation>\n<section><original>C</original><translation>c dở', '');
  assert.deepEqual(secs.map(s => s.translation), ['a', 'b', 'c dở']);
});

test('provider: bỏ part suy luận của Gemini, không mất dòng SSE cuối, usage rỗng không ghi đè', async () => {
  const GeminiAPIProvider = require('../../lib/providers/gemini-api');
  const OpenAICompatibleProvider = require('../../lib/providers/openai-compatible');
  const g = new GeminiAPIProvider('k', 'gemini-2.5-flash');
  const c = g._parseStreamChunk({ candidates: [{ content: { parts: [{ text: 'nghĩ', thought: true }, { text: 'A' }, { text: 'B' }] } }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2, thoughtsTokenCount: 3 } });
  assert.strictEqual(c.text, 'AB');
  assert.strictEqual(c.usage.outputTokens, 5);

  const realFetch = global.fetch;
  try {
    global.fetch = async () => new Response(
      'data: {"choices":[{"delta":{"content":"<translation>Xin chào</translation>"},"finish_reason":"stop"}]}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: {"choices":[],"usage":{}}',
      { headers: { 'content-type': 'text/event-stream' } });
    const p = new OpenAICompatibleProvider('https://x/v1', 'k', 'm');
    const r = await p.translateTextStream('Hello', 'vi', 'auto', false, null);
    assert.strictEqual(r.text, 'Xin chào');
    assert.strictEqual(r.usageStats.inputTokens, 10);
  } finally {
    global.fetch = realFetch;
  }
});

test('markdown: giữ dấu so sánh, ô trống ______, đậm chứa nghiêng không sót dấu *', () => {
  const { parseMarkdown, parseInline } = require('../../lib/markdown-parser');
  const texts = parseMarkdown('>5 mg/L\n\n> trích dẫn').filter(e => e.runs).map(e => [!!e.quote, e.runs.map(r => r.text).join('')]);
  assert.deepStrictEqual(texts, [[false, '>5 mg/L'], [true, 'trích dẫn']]);
  assert.strictEqual(parseInline('Họ tên: ______').map(r => r.text).join(''), 'Họ tên: ______');
  const runs = parseInline('**quan trọng *đặc biệt***');
  assert.ok(runs.every(r => !r.text.includes('*')));
  assert.ok(runs.some(r => r.bold && r.italic && r.text === 'đặc biệt'));
  assert.strictEqual(stripStrayMarkdown('Điền ___ và **y'), 'Điền ___ và y');
});

test('DOCX: giữ bảng Word thành bảng Markdown, thoát dấu | trong ô; admin điều chỉnh không cộng hai lần', async () => {
  const d = require('docx');
  const P = (t) => new d.Paragraph({ children: [new d.TextRun(t)] });
  const cell = (...ps) => new d.TableCell({ children: ps });
  const buf = await d.Packer.toBuffer(new d.Document({ sections: [{ children: [
    P('Mở đầu'),
    new d.Table({ rows: [
      new d.TableRow({ children: [cell(P('Chỉ tiêu')), cell(P('2024'))] }),
      new d.TableRow({ children: [cell(P('Doanh thu'), P('(tỷ)')), cell(P('a | b'))] }),
    ] }),
  ] }] }));
  const { createJob } = require('../server/ingest');
  const u = billing.upsertUserOnLogin({ email: 'docx@gmail.com', name: 'D' });
  const model = billing.listModels({ enabledOnly: true })[0];
  const r = await createJob(u, { kind: 'file', fileName: 'bang.docx', buffer: buf },
    { modelId: model.id, targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'bilingual', templateId: 'default' });
  const md = getDb().prepare('SELECT source_text FROM job_units WHERE job_id = ?').all(r.jobId).map(x => x.source_text).join('\n');
  assert.match(md, /\| Chỉ tiêu \| 2024 \|\n\| --- \| --- \|\n\| Doanh thu \(tỷ\) \| a \\\| b \|/);

  const b1 = billing.adminAdjust(u.id, 1_000_000, 'thưởng', 'admin', 'op-12345678');
  const b2 = billing.adminAdjust(u.id, 1_000_000, 'thưởng', 'admin', 'op-12345678');
  assert.strictEqual(b1, b2);
  assert.throws(() => billing.adminAdjust(u.id, 2_000_000, 'khác', 'admin', 'op-12345678'), /Mã thao tác/);
});

test('cắt văn bản: khối code có dòng trống không bị tách; tiếng Việt cắt sau "! " / "? "', () => {
  const code = '```\nfunction a() {\n\n  return 1;\n}\n```';
  const chunks = chunkMarkdown(`Mở đầu\n\n${code}\n\nKết`, 4000);
  assert.ok(chunks.some(c => c.includes(code)), 'khối code bị tách đôi');
  const long = ('Câu hỏi thử nghiệm dài dòng? ').repeat(200);
  for (const c of chunkMarkdown(long, 1000)) assert.match(c, /\?$/);
});

test('nhận file: chặn sớm file sai bảng mã, ảnh đổi đuôi, định dạng lạ; đọc được UTF-16', async () => {
  const { createJob } = require('../server/ingest');
  const u = billing.upsertUserOnLogin({ email: 'ingest@gmail.com', name: 'I' });
  const model = billing.listModels({ enabledOnly: true })[0];
  const opts = { modelId: model.id, targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'bilingual', templateId: 'default' };
  const up = (fileName, buffer) => createJob(u, { kind: 'file', fileName, buffer }, { ...opts });
  await assert.rejects(up('a.txt', Buffer.from([0x54, 0xea, 0x6e, 0x20, 0x66, 0x69, 0x6c, 0x65])), /UTF-8/); // Windows-1252
  await assert.rejects(up('a.jpg', Buffer.from('không phải ảnh, chỉ là chữ')), /không đúng định dạng/);
  await assert.rejects(up('a.exe', Buffer.from('MZ')), /TXT, MD/);
  const r = await up('u16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Xin chào thế giới', 'utf16le')]));
  assert.strictEqual(getDb().prepare('SELECT source_text FROM job_units WHERE job_id = ?').get(r.jobId).source_text, 'Xin chào thế giới');
  // Thư mục tạm của bước nhận file nằm trong DATA_DIR và được dọn ngay.
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'tmp')), []);
});

test('dọn máy chủ: job thiếu finished_at vẫn bị xoá khi quá hạn; lịch sử credit đếm đúng tổng', () => {
  const { sweep } = require('../server/retention');
  const { ledgerHistory } = require('../server/paging');
  const u = billing.upsertUserOnLogin({ email: 'sweep@gmail.com', name: 'S' });
  const d = getDb();
  const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, status, model_id, target_lang, input_price_per_m, output_price_per_m, units_total, created_at)
    VALUES (?, 'text', 'failed', 'google/x', 'Vietnamese', 1, 2, 1, datetime('now', '-30 hours'))`).run(u.id).lastInsertRowid);
  d.prepare("INSERT INTO job_units(job_id, idx, status, source_text) VALUES (?, 0, 'pending', 'gốc')").run(id);
  sweep();
  assert.ok(d.prepare('SELECT content_purged_at FROM jobs WHERE id = ?').get(id).content_purged_at);

  const { rows, total } = ledgerHistory(d, u.id, { size: 10, offset: 0 });
  assert.strictEqual(total, rows.length); // chỉ có dòng quà đăng ký
});

test('worker: mỗi tài khoản chỉ chạy một job một lúc', () => {
  const { claimJob } = require('../worker/index');
  const u = billing.upsertUserOnLogin({ email: 'claim@gmail.com', name: 'C' });
  const d = getDb();
  const mk = () => Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, units_total)
    VALUES (?, 'text', 'google/x', 'Vietnamese', 1, 2, 1)`).run(u.id).lastInsertRowid);
  const a = mk(), b = mk();
  while (claimJob()) { /* nhận hết job đang chờ của mọi tài khoản */ }
  const st = (id) => d.prepare('SELECT status FROM jobs WHERE id = ?').get(id).status;
  assert.strictEqual(st(a), 'running');
  assert.strictEqual(st(b), 'queued');
});

test('database ghi đè nội dung đã xoá (secure_delete)', () => {
  assert.strictEqual(Number(Object.values(getDb().prepare('PRAGMA secure_delete').get())[0]), 1);
});

test('DOCX: tiêu đề bảng có "$\'" không làm lặp hay mất chữ', () => {
  const { htmlToMarkdown } = require('../server/ingest');
  const md = htmlToMarkdown("<table><tr><td>US$'000</td><td>A$&amp;B</td></tr><tr><td>1</td><td>2</td></tr></table>");
  assert.strictEqual(md.match(/US\$'000/g).length, 1);
  assert.match(md, /A\$&B/);
  assert.match(md, /\| 1 \| 2 \|/);
});

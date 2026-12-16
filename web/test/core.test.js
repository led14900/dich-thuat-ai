const { test } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// ../lib cần thư viện docx nằm trong web/node_modules (giống worker).
process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-test-'));
const { getDb } = require('../server/db');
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
  assert.strictEqual(u2.balance_micro, 500000);
});

test('admin không trừ quá số dư', () => {
  const u = billing.getUserByEmail('a@gmail.com');
  assert.throws(() => billing.adminAdjust(u.id, -10_000_000, 'x', 'admin'), /Số dư không đủ/);
  assert.strictEqual(billing.adminAdjust(u.id, 1_000_000, 'nạp', 'admin'), 1_500_000);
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
  d.prepare('INSERT INTO job_units(job_id, idx) VALUES (?, 0)').run(id);
  const before = billing.getUserByEmail('a@gmail.com').balance_micro;
  const r = billing.chargeUnit(id, 0, { inputTokens: 1000, outputTokens: 1000 }, { markdown: 'x' });
  assert.strictEqual(r.cost, 3000);
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before - 3000);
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
  const body = { id: 9001, gateway: 'MBBank', transferType: 'in', transferAmount: 15000,
    content: `MBVCB.123 ${code.toLowerCase()} chuyen tien`, accountNumber: '111' };
  assert.strictEqual(pay.handleSepayWebhook(body).status, 'matched');
  assert.strictEqual(pay.handleSepayWebhook(body).status, 'duplicate');
  // 15.000đ / 1.500đ = 10 credit
  assert.strictEqual(billing.getUserByEmail('a@gmail.com').balance_micro, before + 10_000_000);

  assert.strictEqual(pay.handleSepayWebhook({ id: 9002, transferType: 'out', transferAmount: 5 }).status, 'ignored');
  assert.strictEqual(pay.handleSepayWebhook({ id: 9003, transferType: 'in', transferAmount: 3000, content: 'khong co ma' }).status, 'unmatched');
  const p = getDb().prepare("SELECT id FROM payments WHERE sepay_id = '9003'").get();
  assert.strictEqual(pay.assignPayment(p.id, 'a@gmail.com', 'admin'), 2_000_000);
  assert.throws(() => pay.assignPayment(p.id, 'a@gmail.com', 'admin'), /đã được cộng/);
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

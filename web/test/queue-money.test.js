/** Hàng đợi, huỷ giữa chừng, phần lỗi, mã nạp tiền, thuật ngữ, bỏ đầu trang. Không gọi AI thật. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-test-'));
const { getDb, setSetting } = require('../server/db');
const billing = require('../server/billing');
const { createJob } = require('../server/ingest');

// Máy chủ AI giả: gửi vài chữ rồi im lặng, để thử ngắt giữa lượt gọi.
let ai, aborted = 0, asked = null, onAsk = () => {};
before(async () => {
  ai = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      asked = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Xin' } }] })}\n\n`);
      onAsk();
    });
    res.on('close', () => { aborted++; });
  }).listen(0, '127.0.0.1');
  await new Promise(r => ai.once('listening', r));
  process.env.AI_BASE_URL = `http://127.0.0.1:${ai.address().port}/v1`;
  process.env.AI_API_KEY = 'mock-only';
  billing.saveModel({ id: 'google/x', label: 'X', input_price_per_m: 1, output_price_per_m: 2, enabled: 1, vision: 1 });
});
after(() => {
  ai.closeAllConnections();
  ai.close();
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const opts = { modelId: 'google/x', targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'clean', templateId: 'default' };
let n = 0;
const customer = () => billing.upsertUserOnLogin({ email: `q${++n}@gmail.com` });
const textJob = (u, extra) => createJob(u, { kind: 'text', text: 'Party A shall pay.' }, { ...opts, ...extra });
const row = (id) => getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id);

test('A01: mã ngắn trong nội dung chuyển khoản chọn đúng QR, sai số tiền thì không rơi sang QR khác', () => {
  process.env.SEPAY_WEBHOOK_KEY = 'k';
  process.env.SEPAY_ACCOUNT_NUMBER = '111';
  const pay = require('../server/payments');
  try {
    const u = customer();
    setSetting('vnd_per_credit', '3000');
    const dear = pay.createTopupRequest(u.id, 30000);
    setSetting('vnd_per_credit', '1500');
    const cheap = pay.createTopupRequest(u.id, 30000);
    const code = (q) => getDb().prepare('SELECT code FROM topup_requests WHERE id = ?').get(q.id).code;
    assert.notStrictEqual(code(dear), code(cheap));
    const content = pay.transferContent(u.id, { code: code(dear) });
    assert.match(content, /^DICH\d{6} [A-Z][2-9][A-Z]{2}$/);
    assert.strictEqual(pay.parseUserId(content), u.id);
    const hook = (id, transferAmount, text) => pay.handleSepayWebhook({ id, transferType: 'in', transferAmount, content: text, accountNumber: '111' });
    assert.strictEqual(hook('m1', 30000, `MBVCB.123 ${content} CT tu 0123`).creditMicro, 10_000_000);
    assert.strictEqual(pay.topupStatus(u.id, dear.id).status, 'paid');
    assert.strictEqual(pay.topupStatus(u.id, cheap.id).status, 'pending');
    // Mã của QR đã trả, chuyển lần nữa: tính theo tỷ giá lúc nhận, QR kia vẫn chờ.
    setSetting('vnd_per_credit', '3000');
    assert.strictEqual(hook('m2', 30000, content).creditMicro, 10_000_000);
    assert.strictEqual(pay.topupStatus(u.id, cheap.id).status, 'pending');
    // Khách gõ tay thiếu mã ngắn: vẫn khớp theo số tiền như trước.
    assert.strictEqual(hook('m3', 30000, pay.paymentCode(u.id)).creditMicro, 20_000_000);
  } finally {
    setSetting('vnd_per_credit', '1500');
    delete process.env.SEPAY_ACCOUNT_NUMBER;
  }
});

test('A12: phần lỗi đếm riêng, Dịch tiếp đặt lại và xếp cuối hàng (A35)', async () => {
  const { resumeJob } = require('../server/resume');
  const { claimJob } = require('../worker/index');
  const d = getDb();
  const a = await textJob(customer());
  d.prepare("UPDATE job_units SET status = 'running' WHERE job_id = ?").run(a.jobId);
  billing.chargeUnit(a.jobId, 0, { inputTokens: 10, outputTokens: 0 }, { error: 'lỗi' });
  assert.deepStrictEqual([row(a.jobId).units_done, row(a.jobId).units_failed], [0, 1]);
  d.prepare("UPDATE jobs SET status = 'failed', finished_at = datetime('now'), created_at = datetime('now', '-1 day'), queued_at = datetime('now', '-1 day') WHERE id = ?").run(a.jobId);
  const b = await textJob(customer());
  d.prepare("UPDATE jobs SET queued_at = datetime('now', '-1 minute') WHERE id = ?").run(b.jobId);
  resumeJob(a.jobId);
  assert.deepStrictEqual([row(a.jobId).status, row(a.jobId).units_failed], ['queued', 0]);
  // Job cũ hơn nhưng vừa Dịch tiếp: xếp sau job đã chờ trước đó.
  assert.strictEqual(claimJob().id, b.jobId);
  assert.strictEqual(claimJob().id, a.jobId);
  d.prepare("UPDATE jobs SET status = 'done' WHERE id IN (?, ?)").run(a.jobId, b.jobId);
});

test('A18: Huỷ ngắt lượt gọi AI, phần dở về chờ và không bị trừ tiền', async () => {
  const { claimJob, runJob } = require('../worker/index');
  const u = customer();
  const j = await textJob(u, { glossary: 'Party A = Bên A\nshareholder = cổ đông' });
  const before = billing.getUserByEmail(u.email).balance_micro;
  onAsk = () => getDb().prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(j.jobId);
  const t = Date.now();
  await runJob(claimJob());
  assert.ok(Date.now() - t < 5000);
  assert.strictEqual(aborted, 1);
  assert.strictEqual(row(j.jobId).status, 'cancelled');
  assert.deepStrictEqual([row(j.jobId).units_done, row(j.jobId).units_failed, row(j.jobId).cost_micro], [0, 0, 0]);
  assert.strictEqual(getDb().prepare('SELECT status FROM job_units WHERE job_id = ?').get(j.jobId).status, 'pending');
  assert.strictEqual(billing.getUserByEmail(u.email).balance_micro, before);
  // P8: chỉ thuật ngữ có trong đoạn được gửi kèm.
  const sent = JSON.stringify(asked);
  assert.match(sent, /Party A.{1,12}= .{1,3}Bên A/);
  assert.doesNotMatch(sent, /shareholder/);
});

test('P8: bảng thuật ngữ đọc theo dòng, báo lỗi dễ hiểu', async () => {
  const { parseGlossary, MAX_PAIRS } = require('../server/glossary');
  assert.deepStrictEqual(parseGlossary('a = b\n\n  force  majeure → bất khả kháng \n').pairs, [['a', 'b'], ['force majeure', 'bất khả kháng']]);
  assert.deepStrictEqual(parseGlossary('').pairs, []);
  assert.match(parseGlossary('không có dấu bằng').error, /từ gốc = từ dịch/);
  assert.match(parseGlossary('A = x\na = y').error, /hai lần/);
  assert.match(parseGlossary(Array.from({ length: MAX_PAIRS + 1 }, (_, i) => `t${i} = d${i}`).join('\n')).error, /tối đa/);
  await assert.rejects(textJob(customer(), { glossary: 'sai' }), /từ gốc = từ dịch/);
});

test('M07: bỏ đầu trang, chân trang chỉ khi khách chọn', () => {
  const { extractPromptFor } = require('../worker/index');
  const base = extractPromptFor({ template_id: 'default', skip_furniture: 0 });
  assert.match(base, /headers and footers as-is/);
  const skip = extractPromptFor({ template_id: 'default', skip_furniture: 1 });
  assert.doesNotMatch(skip, /as-is/);
  assert.match(skip, /Leave out running headers/);
});

test('W7: đọc số trang PDF ngay trong trình duyệt', async () => {
  const { pdfPages, textSizeOf } = await import('../components/docSize.js');
  const enc = (s) => Uint8Array.from(Buffer.from(s, 'latin1')).buffer;
  assert.strictEqual(await pdfPages(enc('%PDF-1.4\n1 0 obj <</Type /Pages /Kids [2 0 R 5 0 R] /Count 12>> endobj\n2 0 obj <</Type/Pages/Count 4>> endobj')), 12);
  // PDF 1.5: cây trang nằm trong object stream nén.
  const head = '3 0 ', obj = '<</Type/Pages/Kids[4 0 R]/Count 37>>';
  const z = require('node:zlib').deflateSync(Buffer.from(head + obj)).toString('latin1');
  assert.strictEqual(await pdfPages(enc(`%PDF-1.5\n7 0 obj <</Type/ObjStm/N 1/First ${head.length}/Filter/FlateDecode/Length ${z.length}>>\nstream\n${z}\nendstream endobj`)), 37);
  assert.strictEqual(await pdfPages(enc('%PDF-1.7 hỏng')), null);
  assert.deepStrictEqual(textSizeOf('a'.repeat(5000)), { kind: 'text', chars: 5000, units: 2 });
});

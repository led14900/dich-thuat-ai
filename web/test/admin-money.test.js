const { test, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-test-'));
const { getDb, jobDir, setSetting, VN_TODAY } = require('../server/db');
after(() => {
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const billing = require('../server/billing');

const newJob = (userId, status = 'queued', extra = {}) => Number(getDb().prepare(
  `INSERT INTO jobs(user_id, kind, status, model_id, target_lang, input_price_per_m, output_price_per_m, units_total, cost_micro)
   VALUES (?, 'text', ?, 'google/x', 'Vietnamese', 1, 1, ?, ?)`
).run(userId, status, extra.units ?? 1, extra.cost ?? 0).lastInsertRowid);

test('A02/A22: điều chỉnh credit chỉ nhận số an toàn; gửi lại opId trả số dư hiện tại; opId sai định dạng bị từ chối', () => {
  const u = billing.upsertUserOnLogin({ email: 'adj@gmail.com' });
  const start = billing.getUserByEmail('adj@gmail.com').balance_micro;
  assert.throws(() => billing.adminAdjust(u.id, 1e25, '', 'admin@x'), /không hợp lệ/);
  assert.throws(() => billing.adminAdjust(u.id, 1.5, '', 'admin@x'), /không hợp lệ/);
  assert.throws(() => billing.adminAdjust(u.id, NaN, '', 'admin@x'), /không hợp lệ/);
  assert.throws(() => billing.adminAdjust(u.id, 1_000_000, '', 'admin@x', 'bad id!'), /Mã thao tác không hợp lệ/);
  assert.strictEqual(billing.getUserByEmail('adj@gmail.com').balance_micro, start);

  const b1 = billing.adminAdjust(u.id, 5_000_000, '', 'admin@x', 'op-aaaaaaaa');
  assert.strictEqual(b1, start + 5_000_000);
  billing.adminAdjust(u.id, 1_000_000, '', 'admin@x', 'op-bbbbbbbb'); // giao dịch xen giữa
  // Gửi lại thao tác đầu: không cộng lần hai, trả số dư HIỆN TẠI.
  assert.strictEqual(billing.adminAdjust(u.id, 5_000_000, '', 'admin@x', 'op-aaaaaaaa'), start + 6_000_000);
  assert.strictEqual(billing.getUserByEmail('adj@gmail.com').balance_micro, start + 6_000_000);
});

test('A03: "Đã tiêu" của người dùng tính cả phí Dịch Cabin', () => {
  const { listAdminUsers } = require('../server/admin');
  const u = billing.upsertUserOnLogin({ email: 'cabinonly@gmail.com' });
  const v = billing.upsertUserOnLogin({ email: 'both@gmail.com' });
  const ins = getDb().prepare(
    `INSERT INTO cabin_sessions(id, user_id, mode, source, model, target_lang, charged_micro, credit_micro_per_min)
     VALUES (?, ?, 'subtitle', 'tab', 'm', 'vi', ?, 1000)`
  );
  ins.run('s1', u.id, 700);
  ins.run('s2', u.id, 300);
  ins.run('s3', v.id, 50);
  newJob(v.id, 'done', { cost: 2000 });
  const { users, totals } = listAdminUsers({ q: '', filter: 'all', sort: 'spent', size: 100, offset: 0 });
  assert.strictEqual(users.find(x => x.id === u.id).spent_micro, 1000);
  assert.strictEqual(users.find(x => x.id === v.id).spent_micro, 2050);
  assert.strictEqual(users.find(x => x.id === v.id).jobs, 1);
  const jobsTotal = getDb().prepare('SELECT COALESCE(SUM(cost_micro), 0) AS s FROM jobs').get().s;
  assert.strictEqual(totals.spent_micro, jobsTotal + 1050);
});

test('A04: "hôm nay" bắt đầu lúc 0 giờ giờ Việt Nam (17:00 UTC hôm trước)', () => {
  const d = getDb();
  const at = (now) => d.prepare(`SELECT ${VN_TODAY.replace("'now'", '?')} AS t`).get(now).t;
  assert.strictEqual(at('2026-03-10 02:00:00'), '2026-03-09 17:00:00'); // 9 giờ sáng giờ VN
  assert.strictEqual(at('2026-03-10 18:30:00'), '2026-03-10 17:00:00'); // 1 giờ 30 sáng hôm sau giờ VN
  assert.strictEqual(at('2026-03-10 16:59:59'), '2026-03-09 17:00:00');
});

test('A05: tìm kiếm trong trang quản trị không phân biệt hoa thường với chữ có dấu', () => {
  const { listAdminUsers, searchPattern } = require('../server/admin');
  const u = billing.upsertUserOnLogin({ email: 'dang@gmail.com', name: 'ĐẶNG Văn A' });
  const ids = (q) => listAdminUsers({ q, filter: 'all', sort: 'new', size: 100, offset: 0 }).users.map(x => x.id);
  assert.ok(ids('đặng').includes(u.id));
  assert.ok(ids('ĐẶNG').includes(u.id));
  assert.ok(!ids('%').includes(u.id)); // ký tự đại diện vẫn được thoát
  assert.strictEqual(searchPattern('  '), null);
  assert.strictEqual(getDb().prepare("SELECT ulower('ĐẶNG') AS v").get().v, 'đặng');
});

test('A06: tạo lại QR cùng số tiền thấy khoản khác đã về từ trước (để trang nạp không báo như tiền mới)', () => {
  process.env.SEPAY_WEBHOOK_KEY = 'k';
  process.env.SEPAY_ACCOUNT_NUMBER = '111';
  const pay = require('../server/payments');
  setSetting('vnd_per_credit', '1500');
  const u = billing.upsertUserOnLogin({ email: 'qr@gmail.com' });
  const q = pay.createTopupRequest(u.id, 30000);
  pay.handleSepayWebhook({ id: 'x1', transferType: 'in', transferAmount: 6000, content: pay.paymentCode(u.id), accountNumber: '111' });
  const again = pay.createTopupRequest(u.id, 30000);
  assert.strictEqual(again.id, q.id);
  // Route /api/topup?amount= trả số này kèm QR, Topup.js lấy làm mốc otherSeen.
  assert.strictEqual(pay.topupStatus(u.id, again.id).other_micro, 4_000_000);
});

test('A08: chỉ trả các con số của khoá API, không trả nguyên phản hồi proxy', () => {
  const { pickUsage } = require('../server/admin');
  const r = pickUsage({ data: { label: 'sk-secret', usage: 3.5, limit: 10, limit_remaining: 6.5, key: 'sk-xyz' } });
  assert.deepStrictEqual(r, { todayUsd: null, todayRequests: null, monthUsd: null, totalUsd: 3.5, limitUsd: 10, remainingUsd: 6.5, balanceUsd: null });
  assert.ok(!JSON.stringify(r).includes('sk-'));
  assert.strictEqual(pickUsage('x'), null);
});

test('A12: bản lưu "failed" không đè bản "done" cùng số phần; chỉ bản hoàn tất mới cho xoá máy chủ', async () => {
  const { shouldReplaceDoc, isCompleteDoc } = await import('../components/docRank.js');
  const failed = { status: 'failed', units_done: 2, units: [{ status: 'done' }, { status: 'failed' }] };
  const done = { status: 'done', units_done: 2, units: [{ status: 'done' }, { status: 'done' }] };
  assert.strictEqual(shouldReplaceDoc(done, failed), false);
  assert.strictEqual(shouldReplaceDoc(failed, done), true);
  assert.strictEqual(shouldReplaceDoc(null, failed), true);
  assert.strictEqual(shouldReplaceDoc(done, { ...done }), true); // bằng nhau: ghi bản mới (file có thể vừa dựng lại)
  assert.strictEqual(isCompleteDoc(done), true);
  assert.strictEqual(isCompleteDoc({ ...failed, status: 'done' }), false);
});

test('A21: tên file tải về cắt theo ký tự, không cắt đôi cặp surrogate', () => {
  const { downloadName, contentDisposition } = require('../server/filename');
  const name = downloadName('x'.repeat(79) + '𠀀𠀀.pdf', 'Vietnamese', 'docx');
  assert.strictEqual(name, 'x'.repeat(79) + '𠀀 - Vietnamese.docx');
  assert.doesNotThrow(() => contentDisposition(name, 'ban-dich.docx'));
  assert.match(contentDisposition(name, 'ban-dich.docx'), /filename\*=UTF-8''x+%F0%A0%80%80/);
  assert.strictEqual(downloadName('***.pdf', 'Vietnamese', 'md'), 'ban-dich - Vietnamese.md');
});

test('A35: Dịch tiếp áp hạn mức tài liệu đang chờ của chủ tài khoản, không xoá file khi bị từ chối', () => {
  const { resumeJob } = require('../server/resume');
  const { MAX_ACTIVE_JOBS } = require('../server/ingest');
  const u = billing.upsertUserOnLogin({ email: 'many@gmail.com' });
  billing.adminAdjust(u.id, 10_000_000, '', 'admin@x');
  const id = newJob(u.id, 'cancelled', { units: 2 });
  getDb().prepare("INSERT INTO job_units(job_id, idx, status) VALUES (?, 0, 'done'), (?, 1, 'pending')").run(id, id);
  fs.mkdirSync(jobDir(id), { recursive: true });
  const docx = path.join(jobDir(id), 'ban-dich.docx');
  fs.writeFileSync(docx, 'x');
  const active = Array.from({ length: MAX_ACTIVE_JOBS }, () => newJob(u.id, 'queued'));
  const r = resumeJob(id);
  assert.strictEqual(r.code, 429);
  assert.match(r.error, /tài liệu chờ dịch/);
  assert.strictEqual(getDb().prepare('SELECT status FROM jobs WHERE id = ?').get(id).status, 'cancelled');
  assert.ok(fs.existsSync(docx));
  // Bớt một job đang chờ thì Dịch tiếp được.
  getDb().prepare("UPDATE jobs SET status = 'done' WHERE id = ?").run(active[0]);
  assert.strictEqual(resumeJob(id), null);
  assert.strictEqual(getDb().prepare('SELECT status FROM jobs WHERE id = ?').get(id).status, 'queued');
  assert.ok(!fs.existsSync(docx));
});

test('A37: cờ bật / đọc ảnh của model không ép theo truthiness', () => {
  const m = { id: 'google/flag', label: 'F', input_price_per_m: 1, output_price_per_m: 1 };
  billing.saveModel({ ...m, enabled: '0', vision: 'false' });
  let row = getDb().prepare('SELECT enabled, vision FROM models WHERE id = ?').get(m.id);
  assert.deepStrictEqual({ ...row }, { enabled: 0, vision: 0 });
  billing.saveModel({ ...m, enabled: true, vision: 1 });
  row = getDb().prepare('SELECT enabled, vision FROM models WHERE id = ?').get(m.id);
  assert.deepStrictEqual({ ...row }, { enabled: 1, vision: 1 });
  assert.throws(() => billing.saveModel({ ...m, enabled: 'yes' }), /không hợp lệ/);
});

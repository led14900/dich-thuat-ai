const { test, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-test-'));
const { getDb, setSetting } = require('../server/db');
after(() => {
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const billing = require('../server/billing');

test('nạp tiền: chốt tỷ giá theo mã QR, khoản khác số tiền dùng tỷ giá lúc nhận, admin gán muộn giữ tỷ giá ngày nhận', () => {
  process.env.SEPAY_WEBHOOK_KEY = 'k';
  process.env.SEPAY_ACCOUNT_NUMBER = '111';
  const pay = require('../server/payments');
  const u = billing.upsertUserOnLogin({ email: 'rate@gmail.com' });
  const code = pay.paymentCode(u.id);
  try {
    setSetting('vnd_per_credit', '1500');
    const q = pay.createTopupRequest(u.id, 30000);
    assert.strictEqual(q.vnd_per_credit, 1500);
    // Bấm tạo QR lại cùng số tiền: dùng lại yêu cầu cũ.
    assert.strictEqual(pay.createTopupRequest(u.id, 30000).id, q.id);
    assert.strictEqual(pay.topupStatus(u.id, q.id).status, 'pending');
    setSetting('vnd_per_credit', '3000'); // admin đổi tỷ giá sau khi khách đã thấy QR

    // Khoản khác số tiền về trước: không làm QR này "đã thanh toán", cộng theo tỷ giá lúc nhận.
    const r1 = pay.handleSepayWebhook({ id: 'r1', transferType: 'in', transferAmount: 6000, content: code, accountNumber: '111' });
    assert.strictEqual(r1.creditMicro, 2_000_000);
    let st = pay.topupStatus(u.id, q.id);
    assert.strictEqual(st.status, 'pending');
    assert.strictEqual(st.other_micro, 2_000_000);

    // Đúng số tiền của QR: cộng theo tỷ giá đã chốt 1.500đ.
    const r2 = pay.handleSepayWebhook({ id: 'r2', transferType: 'in', transferAmount: 30000, content: code, accountNumber: '111' });
    assert.strictEqual(r2.creditMicro, 20_000_000);
    st = pay.topupStatus(u.id, q.id);
    assert.deepStrictEqual([st.status, st.credit_micro, st.other_micro], ['paid', 20_000_000, 2_000_000]);
    // Mã QR của người khác: không đọc được.
    const other = billing.upsertUserOnLogin({ email: 'rate2@gmail.com' });
    assert.strictEqual(pay.topupStatus(other.id, q.id), null);

    // Không khớp mã, nhận lúc tỷ giá 3.000đ; admin gán sau khi tỷ giá đổi sang 1.000đ: vẫn tính 3.000đ.
    pay.handleSepayWebhook({ id: 'r3', transferType: 'in', transferAmount: 9000, content: 'khong ma', accountNumber: '111' });
    setSetting('vnd_per_credit', '1000');
    const p = getDb().prepare("SELECT id FROM payments WHERE sepay_id = 'r3'").get();
    assert.strictEqual(pay.assignPayment(p.id, 'rate@gmail.com', 'admin'), 3_000_000);
  } finally {
    setSetting('vnd_per_credit', '1500');
    delete process.env.SEPAY_ACCOUNT_NUMBER;
  }
});

test('nạp tiền: hai mã QR cùng số tiền khác tỷ giá thì chọn mã có lợi cho khách, theo cả hai thứ tự tạo', () => {
  process.env.SEPAY_WEBHOOK_KEY = 'k';
  process.env.SEPAY_ACCOUNT_NUMBER = '111';
  const pay = require('../server/payments');
  try {
    for (const [i, rates] of [[1500, 3000], [3000, 1500]].entries()) {
      const u = billing.upsertUserOnLogin({ email: `two-qr-${i}@gmail.com` });
      const qs = rates.map((r) => { setSetting('vnd_per_credit', String(r)); return pay.createTopupRequest(u.id, 30000); });
      assert.notStrictEqual(qs[0].id, qs[1].id);
      const res = pay.handleSepayWebhook({ id: `two-qr-${i}`, transferType: 'in', transferAmount: 30000, content: pay.paymentCode(u.id), accountNumber: '111' });
      assert.strictEqual(res.creditMicro, 20_000_000); // 30.000đ / 1.500đ
      const cheap = qs[rates.indexOf(1500)], dear = qs[rates.indexOf(3000)];
      assert.strictEqual(pay.topupStatus(u.id, cheap.id).status, 'paid');
      assert.strictEqual(pay.topupStatus(u.id, dear.id).status, 'pending');
    }
  } finally {
    setSetting('vnd_per_credit', '1500');
    delete process.env.SEPAY_ACCOUNT_NUMBER;
  }
});

test('tạo job: cùng mã yêu cầu không tạo job thứ hai', async () => {
  const { createJob } = require('../server/ingest');
  billing.saveModel({ id: 'google/t', label: 'T', input_price_per_m: 1, output_price_per_m: 1, vision: 1, enabled: 1 });
  const u = billing.upsertUserOnLogin({ email: 'idem@gmail.com' });
  const opts = () => ({ modelId: 'google/t', targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'clean', templateId: 'default', requestId: 'req-12345678' });
  const a = await createJob(u, { kind: 'text', text: 'Hello world' }, opts());
  await assert.rejects(createJob(u, { kind: 'text', text: 'Hello world' }, opts()), /UNIQUE/);
  const row = getDb().prepare('SELECT id FROM jobs WHERE user_id = ? AND request_id = ?').get(u.id, 'req-12345678');
  assert.strictEqual(row.id, a.jobId);
  // Không có mã (bản giao diện cũ): vẫn tạo bình thường, nhiều lần.
  await createJob(u, { kind: 'text', text: 'Hello world' }, { ...opts(), requestId: null });
  await createJob(u, { kind: 'text', text: 'Hello world' }, { ...opts(), requestId: null });
});

test('delta: đọc danh sách trang và phần chữ hiện dần', () => {
  const { parseIdxRanges, parseHave, liveDelta } = require('../server/delta');
  assert.deepStrictEqual([...parseIdxRanges('0-3,7,x,9-8')], [0, 1, 2, 3, 7]);
  assert.strictEqual(parseIdxRanges(null).size, 0);
  // Kẹp theo số trang của job.
  assert.deepStrictEqual([...parseIdxRanges('0-99,200', 3)], [0, 1, 2]);
  assert.strictEqual(parseIdxRanges('0-3', 0).size, 0);
  // Chuỗi lặp lại một khoảng lớn (DoS): phải trả về ngay.
  const evil = Array(2500).fill('0-99998').join(',');
  let t0 = Date.now();
  assert.strictEqual(parseIdxRanges(evil).size, 99_999);
  assert.ok(Date.now() - t0 < 500, `quá chậm: ${Date.now() - t0} ms`);
  t0 = Date.now();
  assert.strictEqual(parseIdxRanges(evil, 40).size, 40);
  assert.ok(Date.now() - t0 < 50, `quá chậm: ${Date.now() - t0} ms`);
  const have = parseHave('2.abc.5,bad,3.zz.1');
  assert.deepStrictEqual(have.get(2), { id: 'abc', len: 5 });
  const row = { idx: 2, live_stage: 'translate', live_id: 'abc', live_text: 'Hello world' };
  assert.deepStrictEqual(liveDelta(row, have), { idx: 2, live_stage: 'translate', live_id: 'abc', live_from: 5, live_text: ' world' });
  // Lượt ghi khác (trang chạy lại): gửi cả chữ.
  assert.strictEqual(liveDelta({ ...row, live_id: 'new' }, have).live_from, undefined);
  assert.strictEqual(liveDelta({ ...row, live_id: 'new' }, have).live_text, 'Hello world');
});

test('worker: ghi phần hiện dần chỉ nối thêm chữ mới, lượt ghi mới đặt lại', async () => {
  const { liveWriter } = require('../worker/index');
  const u = billing.upsertUserOnLogin({ email: 'live@gmail.com' });
  const d = getDb();
  const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, units_total)
    VALUES (?, 'text', 'google/x', 'Vietnamese', 1, 2, 1)`).run(u.id).lastInsertRowid);
  d.prepare("INSERT INTO job_units(job_id, idx, status) VALUES (?, 0, 'running')").run(id);
  const get = () => d.prepare('SELECT live_text, live_stage, live_id FROM job_units WHERE job_id = ?').get(id);
  const w = liveWriter(id, 0, 'extract');
  w('Hello '); w('world');
  await new Promise(r => setTimeout(r, 1400));
  const a = get();
  assert.deepStrictEqual([a.live_text, a.live_stage], ['Hello world', 'extract']);
  w.close();
  const w2 = liveWriter(id, 0, 'translate');
  const b = get();
  assert.deepStrictEqual([b.live_text, b.live_stage], ['', 'translate']);
  assert.notStrictEqual(b.live_id, a.live_id);
  w2('Xin chào');
  await new Promise(r => setTimeout(r, 1400));
  w2.close();
  assert.strictEqual(get().live_text, 'Xin chào');
});

test('worker: ảnh lớn thu về cạnh dài 2000px, ảnh nhỏ giữ nguyên', async () => {
  const sharp = require('sharp');
  const { shrinkImage } = require('../worker/index');
  const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const out = await shrinkImage(big);
  const meta = await sharp(out).metadata();
  assert.deepStrictEqual([meta.width, meta.height, meta.format], [2000, 1500, 'jpeg']);
  const small = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
  assert.strictEqual(await shrinkImage(small), small);
  // Không phải ảnh: trả nguyên để không làm hỏng trang.
  const junk = Buffer.from('not an image');
  assert.strictEqual(await shrinkImage(junk), junk);
});

test('quản trị: tổng đã tiêu theo jobs.cost_micro khớp sổ cái', () => {
  const d = getDb();
  const u = billing.upsertUserOnLogin({ email: 'spent@gmail.com' });
  const id = Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, units_total)
    VALUES (?, 'text', 'google/x', 'Vietnamese', 1, 2, 2)`).run(u.id).lastInsertRowid);
  d.prepare("INSERT INTO job_units(job_id, idx, status) VALUES (?, 0, 'running'), (?, 1, 'running')").run(id, id);
  billing.chargeUnit(id, 0, { inputTokens: 1000, outputTokens: 1000 }, { markdown: 'x' });
  billing.chargeUnit(id, 1, { inputTokens: 500, outputTokens: 0 }, { markdown: 'y' });
  const fromJobs = d.prepare('SELECT SUM(cost_micro) AS s FROM jobs WHERE user_id = ?').get(u.id).s;
  const fromLedger = d.prepare("SELECT -SUM(amount_micro) AS s FROM ledger WHERE user_id = ? AND kind = 'charge'").get(u.id).s;
  assert.strictEqual(fromJobs, fromLedger);
});

test('nhận file: chặn NUL, cùng ngôn ngữ nguồn/đích, kiểm hạn mức trước khi đọc file', async () => {
  const { createJob, MAX_ACTIVE_JOBS } = require('../server/ingest');
  billing.saveModel({ id: 'google/t', label: 'T', input_price_per_m: 1, output_price_per_m: 1, vision: 1, enabled: 1 });
  const u = billing.upsertUserOnLogin({ email: 'nul@gmail.com' });
  const opts = () => ({ modelId: 'google/t', targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'clean', templateId: 'default' });
  await assert.rejects(createJob(u, { kind: 'text', text: 'abc\u0000def' }, opts()), /NUL/);
  await assert.rejects(createJob(u, { kind: 'text', text: 'Hello' }, { ...opts(), sourceLang: 'Vietnamese' }), /giống nhau/);
  const d = getDb();
  for (let i = 0; i < MAX_ACTIVE_JOBS; i++) {
    d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, units_total)
      VALUES (?, 'text', 'google/t', 'Vietnamese', 1, 1, 1)`).run(u.id);
  }
  // PDF hỏng: không được tới bước đọc PDF (sẽ báo "Không đọc được file PDF"), phải báo hạn mức trước.
  await assert.rejects(createJob(u, { kind: 'file', fileName: 'a.pdf', buffer: Buffer.from('không phải pdf') }, opts()),
    /tài liệu chờ dịch/);
});

test('cắt văn bản: khối code / bảng quá dài cắt theo dòng, mỗi phần vẫn là code / bảng hợp lệ', () => {
  const { chunkMarkdown } = require('../server/ingest');
  const fence = (c) => (c.match(/^```/gm) || []).length;
  const oneLine = chunkMarkdown('```js\n' + 'a'.repeat(4000) + '\n```');
  assert.ok(oneLine.length >= 2 && oneLine.every(c => c.length <= 4000 && fence(c) === 2 && c.startsWith('```js\n')));
  const code = '```js\n' + Array.from({ length: 300 }, (_, i) => `line ${i} = foo(bar);`).join('\n') + '\n```\n\nKết';
  const cc = chunkMarkdown(code);
  assert.ok(cc.length >= 2);
  for (const c of cc) { assert.ok(c.length <= 4000); assert.strictEqual(fence(c), 2); }
  assert.strictEqual(cc.join('\n').match(/line \d+ = /g).length, 300);
  const table = '| A | B |\n| --- | --- |\n' + Array.from({ length: 300 }, (_, i) => `| r${i} | value ${i} |`).join('\n');
  const tc = chunkMarkdown(table);
  assert.ok(tc.length >= 2);
  for (const c of tc) {
    assert.ok(c.length <= 4000);
    assert.ok(c.startsWith('| A | B |\n| --- | --- |\n| r'), 'mỗi phần phải có tiêu đề bảng');
  }
  assert.strictEqual(tc.join('\n').match(/\| r\d+ \|/g).length, 300);
});

test('DOCX: giữ chỉ số trên/dưới, bảng có ô gộp không lệch cột', () => {
  const { htmlToMarkdown } = require('../server/ingest');
  const md = htmlToMarkdown('<table><tr><td>A</td><td>B</td><td>C</td></tr>'
    + '<tr><td colspan="2"><p>Total</p></td><td>100</td></tr>'
    + '<tr><td rowspan="2">ID</td><td>12</td><td>34</td></tr><tr><td>56</td><td>78</td></tr></table>'
    + '<p>10<sup>-3</sup> mg · H<sub>2</sub>O</p>');
  assert.match(md, /\| A \| B \| C \|\n\| --- \| --- \| --- \|\n\| Total \| +\| 100 \|\n\| ID \| 12 \| 34 \|\n\| +\| 56 \| 78 \|/);
  assert.match(md, /10<sup>-3<\/sup> mg · H<sub>2<\/sub>O/);
});

test('worker: dừng trước bước đọc ảnh; nhãn trang trắng chỉ áp cho PDF/ảnh; ước tính token theo prompt thật', async () => {
  const { translateUnit, translateOptsFor } = require('../worker/index');
  const { buildTranslatePrompt } = require('../../lib/providers/translate-utils');
  const d = getDb();
  const u = billing.upsertUserOnLogin({ email: 'unit@gmail.com' });
  const mk = (kind) => Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, source_lang, mode, input_price_per_m, output_price_per_m, units_total)
    VALUES (?, ?, 'google/t', 'Vietnamese', 'auto', 'clean', 1, 1, 1)`).run(u.id, kind).lastInsertRowid);
  const calls = [];
  const provider = {
    processImageStream: async () => { calls.push('image'); return { text: 'x' }; },
    translateTextStream: async (t) => { calls.push('translate:' + t); return { text: 'Bản dịch' }; },
  };
  const img = mk('image');
  d.prepare("INSERT INTO job_units(job_id, idx, status) VALUES (?, 0, 'running')").run(img);
  d.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(img);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-'));
  const src = path.join(dir, 'source.png');
  fs.writeFileSync(src, 'không phải ảnh');
  const job = d.prepare('SELECT * FROM jobs WHERE id = ?').get(img);
  await assert.rejects(translateUnit(job, { idx: 0, source_text: null }, provider, src, dir),
    e => e.stopReason === 'cancelled');
  assert.deepStrictEqual(calls, []);

  const txt = d.prepare('SELECT * FROM jobs WHERE id = ?').get(mk('text'));
  const r = await translateUnit(txt, { idx: 0, source_text: '[BLANK PAGE]' }, provider, null, dir);
  assert.deepStrictEqual(calls, ['translate:[BLANK PAGE]']);
  assert.strictEqual(r.markdown, 'Bản dịch');
  assert.ok(r.usage.estimated);
  assert.strictEqual(r.usage.inputTokens, Math.ceil(buildTranslatePrompt('[BLANK PAGE]', 'Vietnamese', 'auto', translateOptsFor(txt)).length / 3));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('giữ chỗ số dư: tài liệu mới bị từ chối khi việc đang chờ đã giữ hết số dư; việc xong thì trả lại', async () => {
  const billing = require('../server/billing');
  const { createJob } = require('../server/ingest');
  const d = getDb();
  const m = d.prepare('SELECT id FROM models WHERE enabled = 1 LIMIT 1').get();
  const id = billing.upsertUserOnLogin({ email: 'giucho@gmail.com' }).id;
  d.prepare('UPDATE users SET balance_micro = 1000 WHERE id = ?').run(id);
  const me = () => d.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const opts = { modelId: m.id, targetLang: 'Vietnamese', sourceLang: 'auto', mode: 'bilingual' };
  const first = await createJob(me(), { kind: 'text', text: 'Hello world' }, opts);
  d.prepare('UPDATE jobs SET estimate_micro = 1200, cost_micro = 200 WHERE id = ?').run(first.jobId);
  assert.strictEqual(billing.reservedMicro(d, id), 1000);
  await assert.rejects(createJob(me(), { kind: 'text', text: 'Hello again' }, opts), /đang giữ/);
  d.prepare("UPDATE jobs SET status = 'done' WHERE id = ?").run(first.jobId);
  assert.strictEqual(billing.reservedMicro(d, id), 0);
  assert.ok((await createJob(me(), { kind: 'text', text: 'Hello again' }, opts)).jobId > 0);
  d.prepare("UPDATE jobs SET status = 'done' WHERE user_id = ?").run(id);
});

test('worker chỉ chạy một video mỗi lúc, vẫn nhận tài liệu của khách khác', () => {
  const billing = require('../server/billing');
  const { claimJob } = require('../worker/index');
  const d = getDb();
  d.prepare("UPDATE jobs SET status = 'done' WHERE status IN ('queued', 'running')").run();
  const add = (email, kind) => Number(d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m)
    VALUES (?, ?, 'm', 'Vietnamese', 1, 1)`).run(billing.upsertUserOnLogin({ email }).id, kind).lastInsertRowid);
  const v1 = add('v1@gmail.com', 'video'), v2 = add('v2@gmail.com', 'video'), doc = add('d1@gmail.com', 'text');
  assert.strictEqual(claimJob().id, v1);
  assert.strictEqual(claimJob().id, doc);
  assert.strictEqual(claimJob(), null);
  d.prepare("UPDATE jobs SET status = 'done' WHERE id = ?").run(v1);
  assert.strictEqual(claimJob().id, v2);
  d.prepare("UPDATE jobs SET status = 'done' WHERE id IN (?, ?)").run(v2, doc);
});

test('DOCX: đo dung lượng thật sau giải nén, kể cả khi file ghi số nhỏ hơn thật', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const JSZip = require('jszip');
  const { assertDocxSize } = require('../server/ingest');
  const zip = new JSZip();
  zip.file('word/document.xml', Buffer.alloc(3 * 1024 * 1024));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'a.docx');
  fs.writeFileSync(file, buf);
  assert.strictEqual(await assertDocxSize(file), 3 * 1024 * 1024);
  await assert.rejects(assertDocxSize(file, 1024 * 1024), /quá lớn sau khi giải nén/);
  const cd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  for (let at = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at >= 0 && at <= cd; at = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) buf.writeUInt32LE(10, at + 24);
  fs.writeFileSync(file, buf);
  await assert.rejects(assertDocxSize(file, 1024 * 1024), /quá lớn sau khi giải nén/);
  fs.writeFileSync(file, 'không phải zip');
  await assert.rejects(assertDocxSize(file), /Không đọc được file Word/);
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('file .md: nhãn theo ngôn ngữ đích, chung bảng nhãn với Word', () => {
  const { buildMarkdown } = require('../server/markdown-export');
  const s = JSON.stringify([{ original: 'Xin chào', translation: 'Hello' }]);
  const units = [{ idx: 0, status: 'done', sections_json: s, markdown: 'x' }, { idx: 1, status: 'failed', error: 'e' }, { idx: 2, status: 'pending' }];
  const en = buildMarkdown(units, { kind: 'pdf', mode: 'two-column', target_lang: 'English' });
  assert.match(en, /<!-- Page 1 -->/);
  assert.match(en, /\| Source \| English \|/);
  assert.match(en, /> Page 2 could not be translated: e/);
  assert.match(en, /> Page 3 has not been translated yet\./);
  assert.doesNotMatch(en, /Trang|Bản gốc|Lỗi khi/);
  const vi = buildMarkdown(units, { kind: 'docx', mode: 'two-column', target_lang: 'Vietnamese' });
  assert.match(vi, /<!-- Phần 1 -->[\s\S]*\| Bản gốc \| Tiếng Việt \|[\s\S]*> Lỗi khi dịch phần 2: e[\s\S]*> Phần 3 chưa được dịch\./);
});

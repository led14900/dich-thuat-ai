/**
 * payments.js — nạp credit tự động bằng chuyển khoản ngân hàng qua SePay.
 *
 * Luồng: khách chọn số tiền → trang hiện mã VietQR với nội dung "DICH000012"
 * (tiền tố + mã khách 6 số) → khách chuyển khoản → SePay gọi webhook
 * /api/sepay/webhook → tìm mã trong nội dung → cộng credit theo tỷ giá.
 *
 * An toàn:
 *  - Webhook phải có đúng khoá (header Authorization: Apikey <SEPAY_WEBHOOK_KEY>).
 *  - Mỗi giao dịch SePay chỉ xử lý một lần (sepay_id UNIQUE + ref ledger UNIQUE).
 *  - Chỉ nhận tiền VÀO, đúng số tài khoản đã cấu hình (nếu có cấu hình).
 *  - Không tìm ra mã khách: lưu "unmatched" để admin gán tay, không mất tiền.
 */
const crypto = require('crypto');
const { getDb, tx, getSetting, MICRO } = require('./db');

const PREFIX = () => (process.env.PAYMENT_PREFIX || 'DICH').toUpperCase().replace(/[^A-Z]/g, '') || 'DICH';

function paymentCode(userId) {
  return `${PREFIX()}${String(userId).padStart(6, '0')}`;
}

/**
 * Tìm mã khách trong nội dung chuyển khoản. Ngân hàng hay chèn thêm chữ,
 * bỏ dấu cách hoặc viết thường, nên so khớp không phân biệt hoa thường và
 * lấy đúng 6 chữ số ngay sau tiền tố.
 */
function parseUserId(...texts) {
  const re = new RegExp(`${PREFIX()}\\s*(\\d{6})`, 'i');
  for (const t of texts) {
    const m = String(t || '').match(re);
    if (m) return Number(m[1]);
  }
  return null;
}

function vndToMicro(vnd) {
  const rate = Number(getSetting('vnd_per_credit')) || 1500;
  return Math.floor((vnd * MICRO) / rate);
}

function checkWebhookAuth(header) {
  const key = process.env.SEPAY_WEBHOOK_KEY || '';
  if (!key) return false;
  // SePay gửi "Apikey <key>"; nhận cả "Bearer <key>" cho chắc.
  const got = String(header || '').replace(/^(apikey|bearer)\s+/i, '').trim();
  const a = Buffer.from(got);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Cộng credit cho một giao dịch đã gắn với user. Gọi trong tx(). */
function _credit(d, paymentId, userId, amountVnd, sepayId, note) {
  const micro = vndToMicro(amountVnd);
  const user = d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId);
  const after = user.balance_micro + micro;
  d.prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(after, userId);
  d.prepare(
    `INSERT INTO ledger(user_id, kind, amount_micro, balance_after_micro, note, ref, created_by)
     VALUES (?, 'topup', ?, ?, ?, ?, ?)`
  ).run(userId, micro, after, note, `sepay:${sepayId}`, 'sepay');
  d.prepare("UPDATE payments SET user_id = ?, credit_micro = ?, status = 'matched' WHERE id = ?").run(userId, micro, paymentId);
  return micro;
}

/**
 * Xử lý body webhook SePay. Trả { status, ... } — luôn idempotent.
 */
function handleSepayWebhook(body) {
  const sepayId = String(body.id ?? '');
  const amount = Math.round(Number(body.transferAmount) || 0);
  if (!sepayId || !(amount > 0)) return { status: 'ignored', reason: 'thiếu id hoặc số tiền' };
  if (String(body.transferType || 'in').toLowerCase() !== 'in') return { status: 'ignored', reason: 'giao dịch tiền ra' };

  const expectedAcc = (process.env.SEPAY_ACCOUNT_NUMBER || '').trim();
  const wrongAccount = expectedAcc && body.accountNumber && String(body.accountNumber).trim() !== expectedAcc;

  return tx((d) => {
    const existing = d.prepare('SELECT id, status FROM payments WHERE sepay_id = ?').get(sepayId);
    if (existing) return { status: 'duplicate', paymentStatus: existing.status };

    const userId = parseUserId(body.code, body.content, body.description);
    const user = userId ? d.prepare('SELECT id FROM users WHERE id = ?').get(userId) : null;
    const status = wrongAccount ? 'ignored' : user ? 'pending' : 'unmatched';

    const r = d.prepare(
      `INSERT INTO payments(sepay_id, gateway, account_number, amount_vnd, content, reference, status, note, raw_json, transaction_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(sepayId, body.gateway || null, body.accountNumber || null, amount, body.content || null,
      body.referenceCode || null, status, wrongAccount ? 'Sai số tài khoản nhận' : null,
      JSON.stringify(body).slice(0, 4000), body.transactionDate || null);
    const paymentId = Number(r.lastInsertRowid);

    if (status !== 'pending') return { status };
    const micro = _credit(d, paymentId, user.id, amount, sepayId,
      `Chuyển khoản ${amount.toLocaleString('vi-VN')}đ${body.referenceCode ? ', mã GD ' + body.referenceCode : ''}`);
    return { status: 'matched', userId: user.id, creditMicro: micro };
  });
}

/** Admin gán giao dịch không khớp mã cho một user. */
function assignPayment(paymentId, email, adminEmail) {
  return tx((d) => {
    const p = d.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!p) throw new Error('Không tìm thấy giao dịch');
    if (p.status === 'matched') throw new Error('Giao dịch này đã được cộng credit');
    const u = d.prepare('SELECT id FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
    if (!u) throw new Error('Không tìm thấy người dùng với email này');
    const micro = _credit(d, p.id, u.id, p.amount_vnd, p.sepay_id,
      `Chuyển khoản ${p.amount_vnd.toLocaleString('vi-VN')}đ (admin gán)`);
    d.prepare('UPDATE payments SET note = ? WHERE id = ?').run(`Gán bởi ${adminEmail}`, p.id);
    return micro;
  });
}

function topupInfo(userId) {
  const bank = process.env.SEPAY_BANK || '';
  const acc = process.env.SEPAY_ACCOUNT_NUMBER || '';
  return {
    enabled: !!(bank && acc && process.env.SEPAY_WEBHOOK_KEY),
    bank, account_number: acc, account_name: process.env.SEPAY_ACCOUNT_NAME || '',
    code: paymentCode(userId),
    vnd_per_credit: Number(getSetting('vnd_per_credit')) || 1500,
    min_vnd: Number(getSetting('topup_min_vnd')) || 0,
    market_vnd_per_usd: Number(getSetting('market_vnd_per_usd')) || 26000,
  };
}

/** Ảnh VietQR do SePay dựng sẵn (số tiền + nội dung điền sẵn trong app ngân hàng). */
function qrUrl(info, amountVnd) {
  const q = new URLSearchParams({ acc: info.account_number, bank: info.bank, amount: String(amountVnd), des: info.code });
  return `https://qr.sepay.vn/img?${q}`;
}

module.exports = { paymentCode, parseUserId, vndToMicro, checkWebhookAuth, handleSepayWebhook, assignPayment, topupInfo, qrUrl };

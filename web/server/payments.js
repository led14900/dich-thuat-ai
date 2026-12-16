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
const { _applyLedger } = require('./billing');

const PREFIX = () => (process.env.PAYMENT_PREFIX || 'DICH').toUpperCase().replace(/[^A-Z]/g, '') || 'DICH';

function paymentCode(userId) {
  return `${PREFIX()}${String(userId).padStart(6, '0')}`;
}

/**
 * Tìm mã khách trong nội dung chuyển khoản. Ngân hàng hay chèn thêm chữ hoặc viết
 * thường, nên so khớp không phân biệt hoa thường. Mã phải đứng riêng (không dính chữ/số
 * phía trước, không có thêm chữ số phía sau) và đủ số chữ số như paymentCode tạo ra:
 * 6 số, hoặc hơn khi mã khách từ 1.000.000 trở lên. Tìm ra hai mã khách KHÁC nhau
 * thì coi như không khớp để admin gán tay, không đoán.
 */
function parseUserId(...texts) {
  // Không nhận "GIAO DICH 000123": diễn giải tự động của ngân hàng hay có cụm này kèm số tham chiếu.
  const re = new RegExp(`(?<![A-Z0-9])(?<!GIAO[\\s._-]*)${PREFIX()}\\s?(\\d{6,9})(?!\\d)`, 'gi');
  const found = new Set();
  for (const t of texts) {
    for (const m of String(t || '').matchAll(re)) {
      const digits = m[1];
      const id = Number(digits);
      // Mã hơn 6 số thì không được có số 0 đứng đầu (paymentCode chỉ đệm 0 tới đủ 6 số).
      if (digits.length > 6 && digits[0] === '0') continue;
      if (id > 0) found.add(id);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

function vndToMicro(vnd) {
  const rate = Number(getSetting('vnd_per_credit')) || 1500;
  return Math.floor((vnd * MICRO) / rate);
}

function checkWebhookAuth(header) {
  const key = process.env.SEPAY_WEBHOOK_KEY || '';
  if (!key) return false;
  // SePay gửi "Apikey <key>"; nhận cả "Bearer <key>" cho chắc.
  const got = String(header || '').trim().replace(/^(apikey|bearer)\s+/i, '').trim();
  const a = Buffer.from(got);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Cộng credit cho một giao dịch đã gắn với user. Gọi trong tx(). */
function _credit(d, paymentId, userId, amountVnd, sepayId, note, createdBy = 'sepay') {
  const micro = vndToMicro(amountVnd);
  // Dùng chung hàm ghi sổ cái với billing.js: một nguồn sự thật cho mọi biến động số dư.
  // createdBy: 'sepay' khi tự khớp mã, email admin khi gán tay (dấu vết kiểm toán trên sổ cái).
  _applyLedger(d, { userId, kind: 'topup', amountMicro: micro, note, ref: `sepay:${sepayId}`, createdBy });
  d.prepare("UPDATE payments SET user_id = ?, credit_micro = ?, status = 'matched' WHERE id = ?").run(userId, micro, paymentId);
  return micro;
}

/**
 * Xử lý body webhook SePay. Trả { status, ... } — luôn idempotent.
 */
function handleSepayWebhook(body) {
  const sepayId = String(body.id ?? '').trim();
  const amount = Math.round(Number(body.transferAmount) || 0);
  if (!sepayId || !(amount > 0)) return { status: 'ignored', reason: 'thiếu id hoặc số tiền' };
  // SePay luôn gửi transferType: thiếu trường này thì không coi là tiền vào.
  if (String(body.transferType || '').toLowerCase() !== 'in') return { status: 'ignored', reason: 'không phải giao dịch tiền vào' };

  const expectedAcc = (process.env.SEPAY_ACCOUNT_NUMBER || '').trim();
  const gotAcc = String(body.accountNumber ?? '').trim();
  const wrongAccount = !!(expectedAcc && gotAcc && gotAcc !== expectedAcc);
  // Không tự cộng, để admin đối soát khi: máy chủ chưa khai báo SEPAY_ACCOUNT_NUMBER (không biết tiền vào
  // đúng tài khoản không), hoặc webhook không ghi tài khoản nhận.
  const noAccountConfig = !expectedAcc;
  const missingAccount = noAccountConfig || !gotAcc;

  return tx((d) => {
    const existing = d.prepare('SELECT id, status FROM payments WHERE sepay_id = ?').get(sepayId);
    if (existing) return { status: 'duplicate', paymentStatus: existing.status };

    const userId = parseUserId(body.code, body.content, body.description);
    const user = userId ? d.prepare('SELECT id FROM users WHERE id = ?').get(userId) : null;
    const status = wrongAccount ? 'ignored' : (user && !missingAccount) ? 'pending' : 'unmatched';
    const note = wrongAccount ? 'Sai số tài khoản nhận'
      : noAccountConfig ? 'Máy chủ chưa khai báo SEPAY_ACCOUNT_NUMBER, cần đối soát trước khi gán'
      : missingAccount ? 'Webhook không ghi số tài khoản nhận, cần đối soát trước khi gán' : null;

    const r = d.prepare(
      `INSERT INTO payments(sepay_id, gateway, account_number, amount_vnd, content, reference, status, note, raw_json, transaction_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(sepayId, body.gateway || null, body.accountNumber || null, amount, body.content || null,
      body.referenceCode || null, status, note,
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
    // Giao dịch "ignored" (sai tài khoản nhận...) không phải tiền vào tài khoản của site: không cho gán.
    if (p.status !== 'unmatched') throw new Error('Chỉ gán được giao dịch chưa khớp mã');
    const u = d.prepare('SELECT id FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
    if (!u) throw new Error('Không tìm thấy người dùng với email này');
    const micro = _credit(d, p.id, u.id, p.amount_vnd, p.sepay_id,
      `Chuyển khoản ${p.amount_vnd.toLocaleString('vi-VN')}đ (admin gán)`, adminEmail || 'admin');
    // Nối thêm, không ghi đè ghi chú đối soát ban đầu (VD "Webhook không ghi số tài khoản nhận").
    d.prepare('UPDATE payments SET note = ? WHERE id = ?').run([p.note, `Gán bởi ${adminEmail}`].filter(Boolean).join(' · '), p.id);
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

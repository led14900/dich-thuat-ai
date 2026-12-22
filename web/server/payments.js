/**
 * payments.js — nạp credit tự động bằng chuyển khoản ngân hàng qua SePay.
 *
 * Luồng: khách chọn số tiền → trang hiện mã VietQR với nội dung "DICH000012 Q7KM"
 * (tiền tố + mã khách 6 số, rồi mã ngắn riêng của lần tạo QR đó) → khách chuyển khoản → SePay gọi webhook
 * /api/sepay/webhook → tìm mã trong nội dung → cộng credit theo tỷ giá.
 * Mỗi lần tạo QR lưu một topup_requests với tỷ giá đang báo: tiền về đúng mã và đúng số tiền thì cộng theo
 * tỷ giá đã chốt, admin đổi tỷ giá giữa chừng không làm khách nhận khác số credit đã thấy.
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

// Mã ngắn của một lần tạo QR: chữ, số, chữ, chữ (bỏ I, O, 0, 1 dễ nhầm). Có chữ số ở giữa nên không trùng từ thường
// mà ngân hàng chèn thêm. Đứng SAU một dấu cách để mã khách "DICH000012" vẫn đứng riêng như trước (mẫu nhận mã của SePay).
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const REQUEST_CODE = `[${LETTERS}][${DIGITS}][${LETTERS}]{2}`;

function newRequestCode() {
  const pick = (set) => set[crypto.randomInt(set.length)];
  return pick(LETTERS) + pick(DIGITS) + pick(LETTERS) + pick(LETTERS);
}

/** Các mã ngắn đứng ngay sau mã khách trong nội dung chuyển khoản (ngân hàng có thể bỏ dấu cách). */
function parseRequestCodes(...texts) {
  const re = new RegExp(`${PREFIX()}\\s?\\d{6,9}[\\s._-]*(${REQUEST_CODE})(?![A-Z0-9])`, 'gi');
  const found = new Set();
  for (const t of texts) for (const m of String(t || '').matchAll(re)) found.add(m[1].toUpperCase());
  return [...found];
}

const currentRate = () => Number(getSetting('vnd_per_credit')) || 1500;

/** rate: tỷ giá đã chốt (đ / credit); không truyền thì dùng tỷ giá hiện tại. */
function vndToMicro(vnd, rate) {
  const r = Number(rate) > 0 ? Number(rate) : currentRate();
  return Math.floor((vnd * MICRO) / r);
}

// Mã QR giữ tỷ giá đã báo trong 7 ngày: đủ cho khách chuyển khoản chậm, không giữ giá cũ mãi.
const QUOTE_DAYS = 7;

/**
 * Ghi lại một lần tạo mã QR với tỷ giá đang báo cho khách. Bấm "Tạo mã QR" lại cùng số tiền
 * (trong 1 ngày, tỷ giá chưa đổi) thì dùng lại yêu cầu cũ, không sinh dòng mới mỗi lần bấm.
 */
function createTopupRequest(userId, amountVnd) {
  const rate = currentRate();
  return tx((d) => {
    const open = d.prepare(
      `SELECT * FROM topup_requests WHERE user_id = ? AND amount_vnd = ? AND payment_id IS NULL
         AND vnd_per_credit = ? AND created_at >= datetime('now', '-1 day') ORDER BY id DESC LIMIT 1`
    ).get(userId, amountVnd, rate);
    const code = () => {
      for (;;) {
        const c = newRequestCode();
        if (!d.prepare('SELECT 1 FROM topup_requests WHERE user_id = ? AND code = ?').get(userId, c)) return c;
      }
    };
    if (open) {
      // Yêu cầu tạo trước khi có mã ngắn: gắn mã để QR hiện lại cũng có.
      if (!open.code) {
        open.code = code();
        d.prepare('UPDATE topup_requests SET code = ? WHERE id = ?').run(open.code, open.id);
      }
      return open;
    }
    const mark = d.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM ledger WHERE user_id = ?').get(userId).m;
    const r = d.prepare('INSERT INTO topup_requests(user_id, amount_vnd, vnd_per_credit, ledger_mark, code) VALUES (?, ?, ?, ?, ?)')
      .run(userId, amountVnd, rate, mark, code());
    return d.prepare('SELECT * FROM topup_requests WHERE id = ?').get(Number(r.lastInsertRowid));
  });
}

/**
 * Yêu cầu nạp còn hạn của giao dịch, khớp mã ngắn trước rồi mới tới số tiền.
 *  - Nội dung có mã ngắn của khách này: chỉ xét đúng mã QR đó. Số tiền khác số đã báo, mã đã dùng hay quá hạn thì
 *    trả undefined (cộng theo tỷ giá lúc nhận tiền), không lấy tỷ giá của mã QR khác.
 *  - Không có mã ngắn (khách tự gõ nội dung, QR cũ): khớp theo ĐÚNG số tiền. Nhiều mã QR cùng số tiền nhưng khác
 *    tỷ giá thì không biết khách quét mã nào, nên chọn mã có lợi cho khách, cùng tỷ giá thì mã mới nhất.
 * before: chỉ nhận yêu cầu tạo trước thời điểm nhận tiền (admin gán muộn không khớp với QR tạo sau đó).
 */
function findOpenRequest(d, userId, amountVnd, before, codes = []) {
  const known = codes.filter(c => d.prepare('SELECT 1 FROM topup_requests WHERE user_id = ? AND code = ?').get(userId, c));
  return d.prepare(
    `SELECT * FROM topup_requests WHERE user_id = ? AND amount_vnd = ? AND payment_id IS NULL
       AND created_at >= datetime(?, '-${QUOTE_DAYS} days') AND created_at <= ?
       ${known.length ? `AND code IN (${known.map(() => '?').join(', ')})` : ''}
     ORDER BY vnd_per_credit ASC, id DESC LIMIT 1`
  ).get(userId, amountVnd, before, before, ...known);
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

/**
 * Cộng credit cho một giao dịch đã gắn với user. Gọi trong tx().
 * Tỷ giá: của mã QR khớp (findOpenRequest) nếu có (giá khách đã thấy), không thì tỷ giá lúc nhận tiền
 * (payments.vnd_per_credit), cuối cùng mới tới tỷ giá hiện tại (giao dịch cũ trước khi có cột này).
 */
function _credit(d, paymentId, userId, amountVnd, sepayId, note, createdBy = 'sepay') {
  const p = d.prepare('SELECT vnd_per_credit, created_at, content, raw_json FROM payments WHERE id = ?').get(paymentId);
  const req = findOpenRequest(d, userId, amountVnd, p.created_at, parseRequestCodes(p.content, p.raw_json));
  const micro = vndToMicro(amountVnd, req?.vnd_per_credit || p.vnd_per_credit);
  // Dùng chung hàm ghi sổ cái với billing.js: một nguồn sự thật cho mọi biến động số dư.
  // createdBy: 'sepay' khi tự khớp mã, email admin khi gán tay (dấu vết kiểm toán trên sổ cái).
  _applyLedger(d, { userId, kind: 'topup', amountMicro: micro, note, ref: `sepay:${sepayId}`, createdBy });
  d.prepare("UPDATE payments SET user_id = ?, credit_micro = ?, status = 'matched' WHERE id = ?").run(userId, micro, paymentId);
  if (req) d.prepare("UPDATE topup_requests SET payment_id = ?, paid_at = datetime('now') WHERE id = ?").run(paymentId, req.id);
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
      `INSERT INTO payments(sepay_id, gateway, account_number, amount_vnd, content, reference, status, note, raw_json, transaction_at, vnd_per_credit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(sepayId, body.gateway || null, body.accountNumber || null, amount, body.content || null,
      body.referenceCode || null, status, note,
      JSON.stringify(body).slice(0, 4000), body.transactionDate || null, currentRate());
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

/**
 * Trạng thái một mã QR cho trang nạp: "paid" chỉ khi đúng giao dịch của mã này đã được cộng
 * (khớp số tiền, sau lúc tạo mã). other_micro: khoản nạp KHÁC về sau lúc tạo mã (số tiền khác,
 * QR cũ...), để giao diện báo có tiền về mà không kết luận nhầm là mã này đã thanh toán.
 */
function topupStatus(userId, requestId) {
  const d = getDb();
  const req = d.prepare('SELECT * FROM topup_requests WHERE id = ? AND user_id = ?').get(requestId, userId);
  if (!req) return null;
  const pay = req.payment_id ? d.prepare('SELECT sepay_id, credit_micro FROM payments WHERE id = ?').get(req.payment_id) : null;
  const { other } = d.prepare(
    `SELECT COALESCE(SUM(amount_micro), 0) AS other FROM ledger
     WHERE user_id = ? AND id > ? AND kind = 'topup' AND amount_micro > 0 AND (ref IS NULL OR ref != ?)`
  ).get(userId, req.ledger_mark, pay ? `sepay:${pay.sepay_id}` : '');
  return {
    id: req.id, status: pay ? 'paid' : 'pending', amount_vnd: req.amount_vnd,
    credit_micro: pay ? pay.credit_micro : 0, other_micro: other,
  };
}

function topupInfo(userId) {
  const bank = process.env.SEPAY_BANK || '';
  const acc = process.env.SEPAY_ACCOUNT_NUMBER || '';
  return {
    enabled: !!(bank && acc && process.env.SEPAY_WEBHOOK_KEY),
    bank, account_number: acc, account_name: process.env.SEPAY_ACCOUNT_NAME || '',
    code: paymentCode(userId),
    vnd_per_credit: currentRate(),
    min_vnd: Number(getSetting('topup_min_vnd')) || 0,
    market_vnd_per_usd: Number(getSetting('market_vnd_per_usd')) || 26000,
  };
}

/** Nội dung chuyển khoản của một mã QR: mã khách, dấu cách, mã ngắn. */
const transferContent = (userId, request) => [paymentCode(userId), request?.code].filter(Boolean).join(' ');

/** Ảnh VietQR do SePay dựng sẵn (số tiền + nội dung điền sẵn trong app ngân hàng). */
function qrUrl(info, amountVnd) {
  const q = new URLSearchParams({ acc: info.account_number, bank: info.bank, amount: String(amountVnd), des: info.code });
  return `https://qr.sepay.vn/img?${q}`;
}

module.exports = { paymentCode, parseUserId, parseRequestCodes, transferContent, vndToMicro, checkWebhookAuth, handleSepayWebhook, assignPayment, topupInfo, qrUrl,
  createTopupRequest, topupStatus };

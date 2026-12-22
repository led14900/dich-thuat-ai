/**
 * Trả trước từng phút. Giá cố định suốt phiên, cả khi nối lại; các mốc thời gian
 * do relay đo bằng đồng hồ đơn điệu, không dùng giờ client hay giờ của ProxyAI.
 */
const { getDb, tx } = require('../db');
const { _applyLedger } = require('../billing');
const { CABIN_ERRORS: E } = require('./protocol');

function account(userId) {
  return getDb().prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(userId);
}

function prepay(session, minute) {
  const { id, userId, price, model, mode, source, target_lang } = session;
  return tx(d => {
    const user = account(userId);
    if (!user || user.is_blocked) return { error: E.UNAUTHORIZED };
    if (user.balance_micro < price) return { error: E.INSUFFICIENT_CREDIT, balance: user.balance_micro };
    if (minute === 1) {
      d.prepare(`INSERT INTO cabin_sessions(id, user_id, model, mode, source, target_lang, credit_micro_per_min)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, userId, model, mode, source, target_lang, price);
    }
    const updated = d.prepare(`UPDATE cabin_sessions SET charged_micro = charged_micro + ?, seconds = ?
                               WHERE id = ? AND ended_at IS NULL AND charged_micro = ?`)
      .run(price, (minute - 1) * 60, id, (minute - 1) * price);
    if (!updated.changes) throw new Error('Sai thứ tự trả trước Cabin');
    const balance = _applyLedger(d, {
      userId, kind: 'cabin', amountMicro: -price, ref: `cabin:${id}:${minute}`,
      note: `Dịch Cabin, phút ${minute}`,
    });
    return { balance };
  });
}

/** Mốc thời lượng ghi định kỳ (relay, ~10 giây một lần): máy chủ tắt đột ngột thì biết đã dùng tới đâu để hoàn phần dư. */
const MARK_SECONDS = 10;
function markSeconds(id, seconds) {
  getDb().prepare('UPDATE cabin_sessions SET seconds = ? WHERE id = ? AND ended_at IS NULL AND seconds < ?').run(seconds, id, seconds);
}

function settle(id, seconds, reason) {
  return tx(d => {
    const row = d.prepare('SELECT * FROM cabin_sessions WHERE id = ?').get(id);
    const userId = row.user_id;
    let balance = account(userId).balance_micro;
    if (row.ended_at) return { seconds: row.seconds, charged_micro: row.charged_micro, balance_micro: balance };
    // 6 khối 10 giây/phút. Chỉ làm tròn micro một lần cho phần lẻ, không cộng dồn sai số.
    const price = row.credit_micro_per_min;
    seconds = Math.min(Math.ceil(seconds), (row.charged_micro / price) * 60);
    const charged = Math.round(Math.ceil(seconds / 10) * price / 6);
    const refund = row.charged_micro - charged;
    if (refund > 0) {
      balance = _applyLedger(d, {
        userId, kind: 'refund', amountMicro: refund, ref: `cabin:${id}:refund`,
        note: 'Hoàn phần phút Dịch Cabin chưa dùng',
      });
    }
    d.prepare(`UPDATE cabin_sessions SET ended_at = datetime('now'), seconds = ?, charged_micro = ?, end_reason = ?
               WHERE id = ?`).run(seconds, charged, reason, id);
    return { seconds, charged_micro: charged, balance_micro: balance };
  });
}

// Chỉ server.js gọi một lần, KHÔNG gọi từ migrate (worker và route Next cũng mở DB).
// Tính tới mốc ghi cuối cộng một khoảng ghi (phiên có thể đã chạy thêm chừng đó), hoàn phần phút còn lại;
// ghi rõ lý do để không lẫn với mất kết nối.
function closeOrphans() {
  for (const { id, seconds } of getDb().prepare('SELECT id, seconds FROM cabin_sessions WHERE ended_at IS NULL').all()) {
    // Một phiên lỗi không được chặn web khởi động hay các phiên khác.
    try { settle(id, seconds + MARK_SECONDS, 'server_restart'); } catch { console.error('[cabin]', id, 'orphan_settlement_error'); }
  }
}

module.exports = { account, prepay, settle, closeOrphans, markSeconds, MARK_SECONDS };

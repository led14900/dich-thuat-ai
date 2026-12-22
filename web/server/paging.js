const { CABIN_LANGUAGES } = require('./cabin/protocol');

/**
 * Phân trang cho các API danh sách: ?page=1&size=20 → { page, size, offset }.
 * Trả kèm total để giao diện biết có bao nhiêu trang (components/Pager.js).
 */
function pageArgs(req, { size: def = 20, max = 100 } = {}) {
  const sp = new URL(req.url).searchParams;
  const size = Math.min(max, Math.max(1, parseInt(sp.get('size'), 10) || def));
  // Chặn trần: ?page=1e30 làm OFFSET vượt số nguyên an toàn, SQLite báo lỗi thành 500.
  const page = Math.min(1_000_000, Math.max(1, parseInt(sp.get('page'), 10) || 1));
  return { page, size, offset: (page - 1) * size };
}

/**
 * Lịch sử credit của một user: giao dịch thường (nạp, tặng, điều chỉnh…) từng dòng,
 * phí dịch gộp 1 dòng cho mỗi tài liệu (estimated = 1: có phần tính theo token ước tính, xem ESTIMATED_NOTE), phí Dịch Cabin (trả trước từng phút + hoàn phần dư) gộp 1 dòng mỗi phiên. Sắp theo dòng sổ cái mới nhất, phân trang trong SQL
 * để tài liệu cũ vẫn xem được (trước đây cắt cứng 100/200 dòng).
 */
// Dòng sổ cái của Dịch Cabin: phí từng phút (kind cabin) và tiền hoàn cuối phiên, ref đều là cabin:<id phiên>:…
// Tên ngôn ngữ ngay trong SQL (danh sách cố định trong code, không phải dữ liệu người dùng).
const LANG_NAME = `CASE s.target_lang ${CABIN_LANGUAGES.map(([c, n]) => `WHEN '${c}' THEN '${n.replace('Tiếng', 'tiếng')}'`).join(' ')} ELSE s.target_lang END`;
const CABIN = "(kind = 'cabin' OR (kind = 'refund' AND ref LIKE 'cabin:%'))";
const HISTORY_SQL = `
  WITH rows AS (
    SELECT id AS sort_id, kind, job_id, note, created_by, created_at, amount_micro, balance_after_micro,
           NULL AS file_name, NULL AS job_kind, NULL AS units_charged, NULL AS input_tokens,
           NULL AS output_tokens, NULL AS units_total, 0 AS estimated
    FROM ledger WHERE user_id = :uid AND kind != 'charge' AND NOT (${CABIN})
    UNION ALL
    SELECT c.sort_id, 'cabin', NULL,
           CASE WHEN s.id IS NOT NULL AND s.ended_at IS NULL THEN 'Đang chạy (trả trước theo phút)'
                WHEN s.end_reason = 'server_restart' THEN 'Kết thúc bất thường (máy chủ khởi động lại)'
                WHEN s.seconds >= 60 THEN 'Thời lượng ' || (s.seconds / 60) || ' phút' || CASE WHEN s.seconds % 60 > 0 THEN ' ' || (s.seconds % 60) || ' giây' ELSE '' END
                ELSE 'Thời lượng ' || COALESCE(s.seconds, 0) || ' giây' END
             || COALESCE(' · dịch sang ' || ${LANG_NAME}, ''),
           NULL, c.created_at, c.amount_micro, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0
    FROM (SELECT substr(ref, 7, 36) AS sid, MAX(id) AS sort_id, MAX(created_at) AS created_at, SUM(amount_micro) AS amount_micro
          FROM ledger WHERE user_id = :uid AND ${CABIN} GROUP BY sid) c
    LEFT JOIN cabin_sessions s ON s.id = c.sid
    UNION ALL
    SELECT c.sort_id, 'charge', c.job_id, NULL, NULL, c.created_at, c.amount_micro, NULL,
           j.file_name, j.kind, c.n, j.input_tokens, j.output_tokens, j.units_total, c.estimated
    FROM (SELECT job_id, MAX(id) AS sort_id, MAX(created_at) AS created_at, SUM(amount_micro) AS amount_micro, COUNT(*) AS n,
                 MAX(COALESCE(note, '') LIKE '%(ước tính%') AS estimated
          FROM ledger WHERE user_id = :uid AND kind = 'charge' GROUP BY job_id) c
    LEFT JOIN jobs j ON j.id = c.job_id
  )`;
// Gộp sổ cái trước rồi mới JOIN jobs: SQL chuẩn (cột của jobs không nằm ngoài GROUP BY), chạy được cả trên Postgres.

function ledgerHistory(db, userId, { size, offset }) {
  const rows = db.prepare(`${HISTORY_SQL} SELECT * FROM rows ORDER BY sort_id DESC LIMIT :size OFFSET :offset`)
    .all({ uid: userId, size, offset });
  // Đếm thẳng trên ledger (index ledger_user_kind), không chạy lại cả CTE kèm JOIN chỉ để lấy tổng số dòng.
  const { total } = db.prepare(
    `SELECT (SELECT COUNT(*) FROM ledger WHERE user_id = :uid AND kind != 'charge' AND NOT ${CABIN})
          + (SELECT COUNT(DISTINCT substr(ref, 7, 36)) FROM ledger WHERE user_id = :uid AND ${CABIN})
          + (SELECT COUNT(DISTINCT COALESCE(job_id, -1)) FROM ledger WHERE user_id = :uid AND kind = 'charge') AS total`
  ).get({ uid: userId });
  return { rows, total };
}

module.exports = { pageArgs, ledgerHistory };

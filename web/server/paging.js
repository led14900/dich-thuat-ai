/**
 * Phân trang cho các API danh sách: ?page=1&size=20 → { page, size, offset }.
 * Trả kèm total để giao diện biết có bao nhiêu trang (components/Pager.js).
 */
function pageArgs(req, { size: def = 20, max = 100 } = {}) {
  const sp = new URL(req.url).searchParams;
  const size = Math.min(max, Math.max(1, parseInt(sp.get('size'), 10) || def));
  const page = Math.max(1, parseInt(sp.get('page'), 10) || 1);
  return { page, size, offset: (page - 1) * size };
}

/**
 * Lịch sử credit của một user: giao dịch thường (nạp, tặng, điều chỉnh…) từng dòng,
 * phí dịch gộp 1 dòng cho mỗi tài liệu. Sắp theo dòng sổ cái mới nhất, phân trang trong SQL
 * để tài liệu cũ vẫn xem được (trước đây cắt cứng 100/200 dòng).
 */
const HISTORY_SQL = `
  WITH rows AS (
    SELECT id AS sort_id, kind, job_id, note, created_by, created_at, amount_micro, balance_after_micro,
           NULL AS file_name, NULL AS job_kind, NULL AS units_charged, NULL AS input_tokens,
           NULL AS output_tokens, NULL AS units_total
    FROM ledger WHERE user_id = :uid AND kind != 'charge'
    UNION ALL
    SELECT MAX(l.id), 'charge', l.job_id, NULL, NULL, MAX(l.created_at), SUM(l.amount_micro), NULL,
           j.file_name, j.kind, COUNT(*), j.input_tokens, j.output_tokens, j.units_total
    FROM ledger l LEFT JOIN jobs j ON j.id = l.job_id
    WHERE l.user_id = :uid AND l.kind = 'charge' GROUP BY l.job_id
  )`;

function ledgerHistory(db, userId, { size, offset }) {
  const rows = db.prepare(`${HISTORY_SQL} SELECT * FROM rows ORDER BY sort_id DESC LIMIT :size OFFSET :offset`)
    .all({ uid: userId, size, offset });
  const { total } = db.prepare(`${HISTORY_SQL} SELECT COUNT(*) AS total FROM rows`).get({ uid: userId });
  return { rows, total };
}

module.exports = { pageArgs, ledgerHistory };

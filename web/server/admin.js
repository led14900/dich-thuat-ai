/**
 * admin.js — truy vấn dùng chung cho các API trang quản trị.
 */
const { getDb } = require('./db');

/** Từ khoá tìm kiếm → mẫu LIKE (đã thoát ký tự đại diện), so với cột bọc ulower(). Rỗng → null. */
function searchPattern(q) {
  const raw = String(q || '').trim().normalize('NFC').toLowerCase();
  return raw ? `%${raw.replace(/[\\%_]/g, '\\$&')}%` : null;
}

// Bộ lọc và cách sắp xếp nhận từ giao diện; giá trị lạ thì về mặc định (không ghép chuỗi người dùng vào SQL).
const USER_FILTERS = {
  all: '',
  balance: 'u.balance_micro > 0',
  negative: 'u.balance_micro < 0',
  blocked: 'u.is_blocked = 1',
  new: "u.created_at >= datetime('now', '-7 days')",
};
const USER_SORTS = {
  new: 'u.id DESC',
  balance: 'u.balance_micro DESC, u.id DESC',
  spent: 'spent_micro DESC, u.id DESC',
  login: "COALESCE(u.last_login_at, '') DESC, u.id DESC",
};

/**
 * Danh sách người dùng cho tab Người dùng. "Đã tiêu" = phí dịch tài liệu (jobs.cost_micro, chargeUnit cộng đúng
 * số trừ trong sổ cái vào đây) + phí Dịch Cabin sau hoàn (cabin_sessions.charged_micro; phiên đang mở tính theo số đã trừ).
 * Mỗi bảng GROUP BY một lần, không chạy subquery riêng cho từng user; sắp theo "đã tiêu" cũng dùng được.
 */
function listAdminUsers({ q, filter, sort, size, offset }) {
  const like = searchPattern(q);
  const f = USER_FILTERS[filter] ?? '';
  const order = USER_SORTS[sort] || USER_SORTS.new;
  const conds = [];
  if (like) conds.push("(ulower(u.email) LIKE :q ESCAPE '\\' OR ulower(COALESCE(u.name, '')) LIKE :q ESCAPE '\\')");
  if (f) conds.push(f);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const params = like ? { q: like } : {};
  const db = getDb();
  const users = db.prepare(
    `WITH agg AS (SELECT user_id, COALESCE(SUM(cost_micro), 0) AS spent_micro, COUNT(*) AS jobs, MAX(created_at) AS last_job_at
                  FROM jobs GROUP BY user_id),
          cab AS (SELECT user_id, COALESCE(SUM(charged_micro), 0) AS spent_micro FROM cabin_sessions GROUP BY user_id)
     SELECT u.id, u.email, u.name, u.image, u.balance_micro, u.is_blocked, u.created_at, u.last_login_at,
       COALESCE(a.spent_micro, 0) + COALESCE(c.spent_micro, 0) AS spent_micro, COALESCE(a.jobs, 0) AS jobs, a.last_job_at
     FROM users u LEFT JOIN agg a ON a.user_id = u.id LEFT JOIN cab c ON c.user_id = u.id ${where}
     ORDER BY ${order} LIMIT :size OFFSET :offset`
  ).all({ ...params, size, offset });
  const { matched } = db.prepare(`SELECT COUNT(*) AS matched FROM users u ${where}`).get(params);
  const totals = db.prepare(
    `SELECT COUNT(*) AS users, COALESCE(SUM(balance_micro), 0) AS balance_micro,
       SUM(created_at >= datetime('now', '-7 days')) AS week,
       SUM(is_blocked) AS blocked, SUM(balance_micro > 0) AS with_balance, SUM(balance_micro < 0) AS negative,
       SUM(last_login_at >= datetime('now', '-7 days')) AS active_week,
       (SELECT COALESCE(SUM(cost_micro), 0) FROM jobs) + (SELECT COALESCE(SUM(charged_micro), 0) FROM cabin_sessions) AS spent_micro
     FROM users`
  ).get();
  for (const k of Object.keys(totals)) totals[k] = Number(totals[k]) || 0;
  return { users, totals, total: matched };
}

/** Chỉ lấy các con số đã dùng / hạn mức, không trả nguyên phản hồi của proxy. */
function pickUsage(k) {
  const x = k?.data || k;
  if (!x || typeof x !== 'object') return null;
  const u = x.usage;
  const num = (v) => (v == null || typeof v === 'object' || !Number.isFinite(Number(v)) ? null : Number(v));
  const out = {
    todayUsd: num(u?.today?.usd), todayRequests: num(u?.today?.requests),
    monthUsd: num(u?.month?.usd), totalUsd: num(u?.total?.usd) ?? (typeof u !== 'object' ? num(u) : null),
    limitUsd: num(x.limit), remainingUsd: num(x.limit_remaining), balanceUsd: num(x.balance),
  };
  return Object.values(out).some(v => v != null) ? out : null;
}

module.exports = { searchPattern, listAdminUsers, pickUsage };

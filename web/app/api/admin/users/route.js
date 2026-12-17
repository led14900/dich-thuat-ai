import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

// Bộ lọc và cách sắp xếp nhận từ giao diện; giá trị lạ thì về mặc định (không ghép chuỗi người dùng vào SQL).
const FILTERS = {
  all: '',
  balance: 'u.balance_micro > 0',
  negative: 'u.balance_micro < 0',
  blocked: 'u.is_blocked = 1',
  new: "u.created_at >= datetime('now', '-7 days')",
};
const SORTS = {
  new: 'u.id DESC',
  balance: 'u.balance_micro DESC, u.id DESC',
  spent: 'spent_micro DESC, u.id DESC',
  login: "COALESCE(u.last_login_at, '') DESC, u.id DESC",
};

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  const sp = new URL(req.url).searchParams;
  const raw = (sp.get('q') || '').trim().toLowerCase();
  const filter = FILTERS[sp.get('filter')] ?? '';
  const order = SORTS[sp.get('sort')] || SORTS.new;
  // Thoát ký tự đại diện của LIKE: email Gmail hay có "_", gõ "%" không được khớp cả bảng.
  const q = `%${raw.replace(/[\\%_]/g, '\\$&')}%`;
  const conds = [];
  if (raw) conds.push("(lower(u.email) LIKE :q ESCAPE '\\' OR lower(COALESCE(u.name, '')) LIKE :q ESCAPE '\\')");
  if (filter) conds.push(filter);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const params = raw ? { q } : {};
  const db = getDb();
  // Tổng đã tiêu lấy từ jobs.cost_micro (chargeUnit cộng đúng số trừ trong sổ cái vào đây): một lần GROUP BY
  // trên jobs (index jobs_user), không chạy subquery riêng cho từng user; sắp theo "đã tiêu" cũng dùng được.
  const users = db.prepare(
    `WITH agg AS (SELECT user_id, COALESCE(SUM(cost_micro), 0) AS spent_micro, COUNT(*) AS jobs, MAX(created_at) AS last_job_at
                  FROM jobs GROUP BY user_id)
     SELECT u.id, u.email, u.name, u.image, u.balance_micro, u.is_blocked, u.created_at, u.last_login_at,
       COALESCE(a.spent_micro, 0) AS spent_micro, COALESCE(a.jobs, 0) AS jobs, a.last_job_at
     FROM users u LEFT JOIN agg a ON a.user_id = u.id ${where}
     ORDER BY ${order} LIMIT :size OFFSET :offset`
  ).all({ ...params, size, offset });
  const { matched } = db.prepare(`SELECT COUNT(*) AS matched FROM users u ${where}`).get(params);
  const totals = db.prepare(
    `SELECT COUNT(*) AS users, COALESCE(SUM(balance_micro), 0) AS balance_micro,
       SUM(created_at >= datetime('now', '-7 days')) AS week,
       SUM(is_blocked) AS blocked, SUM(balance_micro > 0) AS with_balance, SUM(balance_micro < 0) AS negative,
       SUM(last_login_at >= datetime('now', '-7 days')) AS active_week,
       (SELECT COALESCE(SUM(cost_micro), 0) FROM jobs) AS spent_micro
     FROM users`
  ).get();
  for (const k of Object.keys(totals)) totals[k] = Number(totals[k]) || 0;
  return json({ users, totals, total: matched, page, size });
});

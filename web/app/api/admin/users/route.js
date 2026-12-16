import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  // Thoát ký tự đại diện của LIKE: email Gmail hay có "_", gõ "%" không được khớp cả bảng.
  const q = `%${(new URL(req.url).searchParams.get('q') || '').trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  const users = getDb().prepare(
    `SELECT u.id, u.email, u.name, u.balance_micro, u.is_blocked, u.created_at, u.last_login_at,
       (SELECT COALESCE(-SUM(amount_micro), 0) FROM ledger WHERE user_id = u.id AND kind = 'charge') AS spent_micro,
       (SELECT COUNT(*) FROM jobs WHERE user_id = u.id) AS jobs
     FROM users u WHERE lower(u.email) LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name, '')) LIKE ? ESCAPE '\\'
     ORDER BY u.id DESC LIMIT ? OFFSET ?`
  ).all(q, q, size, offset);
  const { matched } = getDb().prepare(
    "SELECT COUNT(*) AS matched FROM users u WHERE lower(u.email) LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name, '')) LIKE ? ESCAPE '\\'"
  ).get(q, q);
  const totals = getDb().prepare(
    `SELECT COUNT(*) AS users, COALESCE(SUM(balance_micro), 0) AS balance_micro,
       (SELECT COALESCE(-SUM(amount_micro), 0) FROM ledger WHERE kind = 'charge') AS spent_micro
     FROM users`
  ).get();
  return json({ users, totals, total: matched, page, size });
});

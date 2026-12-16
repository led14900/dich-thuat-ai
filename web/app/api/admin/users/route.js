import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const q = `%${(new URL(req.url).searchParams.get('q') || '').trim().toLowerCase()}%`;
  const users = getDb().prepare(
    `SELECT u.id, u.email, u.name, u.balance_micro, u.is_blocked, u.created_at, u.last_login_at,
       (SELECT COALESCE(-SUM(amount_micro), 0) FROM ledger WHERE user_id = u.id AND kind = 'charge') AS spent_micro,
       (SELECT COUNT(*) FROM jobs WHERE user_id = u.id) AS jobs
     FROM users u WHERE lower(u.email) LIKE ? OR lower(COALESCE(u.name, '')) LIKE ?
     ORDER BY u.id DESC LIMIT 200`
  ).all(q, q);
  const totals = getDb().prepare(
    `SELECT COUNT(*) AS users, COALESCE(SUM(balance_micro), 0) AS balance_micro,
       (SELECT COALESCE(-SUM(amount_micro), 0) FROM ledger WHERE kind = 'charge') AS spent_micro
     FROM users`
  ).get();
  return json({ users, totals });
});

import { handler, requireUser, json } from '@/server/session';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  const u = await requireUser();
  const ledger = getDb().prepare(
    `SELECT kind, job_id, note, created_at, amount_micro, balance_after_micro FROM ledger
     WHERE user_id = ? AND kind != 'charge' ORDER BY id DESC LIMIT 100`
  ).all(u.id);
  // Phí dịch gộp theo job cho dễ đọc; chi tiết từng trang xem trong trang job.
  const charges = getDb().prepare(
    `SELECT l.job_id, j.file_name, SUM(l.amount_micro) AS amount_micro, MAX(l.created_at) AS created_at, COUNT(*) AS n
     FROM ledger l LEFT JOIN jobs j ON j.id = l.job_id
     WHERE l.user_id = ? AND l.kind = 'charge' GROUP BY l.job_id ORDER BY MAX(l.id) DESC LIMIT 100`
  ).all(u.id);
  return json({
    user: { id: u.id, email: u.email, name: u.name, image: u.image, isAdmin: u.isAdmin, balance_micro: u.balance_micro },
    ledger, charges,
  });
});

import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { assignPayment } from '@/server/payments';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  const payments = getDb().prepare(
    `SELECT p.id, p.sepay_id, p.gateway, p.amount_vnd, p.content, p.reference, p.status, p.note,
       p.credit_micro, p.transaction_at, p.created_at, u.email
     FROM payments p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT ? OFFSET ?`
  ).all(size, offset);
  const { total } = getDb().prepare('SELECT COUNT(*) AS total FROM payments').get();
  const totals = getDb().prepare(
    "SELECT COALESCE(SUM(amount_vnd), 0) AS vnd, COUNT(*) AS n FROM payments WHERE status = 'matched'"
  ).get();
  return json({ payments, total, page, size, totals, webhook: `${(process.env.NEXTAUTH_URL || '').replace(/\/+$/, '')}/api/sepay/webhook` });
});

/** body: { id, email } — gán giao dịch không khớp mã cho user. */
export const POST = handler(async (req) => {
  const admin = await requireAdmin();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  const { id, email } = body;
  try {
    return json({ ok: true, credit_micro: assignPayment(Number(id), email, admin.email) });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
});

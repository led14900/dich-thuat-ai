import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { assignPayment } from '@/server/payments';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  // Lọc theo trạng thái: chỉ nhận đúng các giá trị đã biết, không ghép chuỗi người dùng vào SQL.
  const st = new URL(req.url).searchParams.get('status');
  const where = ['matched', 'unmatched', 'ignored'].includes(st) ? 'WHERE p.status = :st' : '';
  const params = where ? { st } : {};
  const db = getDb();
  const payments = db.prepare(
    `SELECT p.id, p.sepay_id, p.gateway, p.amount_vnd, p.content, p.reference, p.status, p.note,
       p.credit_micro, p.transaction_at, p.created_at, u.email
     FROM payments p LEFT JOIN users u ON u.id = p.user_id ${where} ORDER BY p.id DESC LIMIT :size OFFSET :offset`
  ).all({ ...params, size, offset });
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM payments p ${where}`).get(params);
  const totals = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN status = 'matched' THEN amount_vnd END), 0) AS vnd,
       SUM(status = 'matched') AS n,
       COALESCE(SUM(CASE WHEN status = 'matched' AND created_at >= datetime('now', '-30 days') THEN amount_vnd END), 0) AS month_vnd,
       SUM(status = 'matched' AND created_at >= datetime('now', '-30 days')) AS month_n,
       COALESCE(SUM(CASE WHEN status = 'matched' AND created_at >= datetime('now', 'start of day') THEN amount_vnd END), 0) AS today_vnd,
       COALESCE(SUM(CASE WHEN status = 'matched' THEN credit_micro END), 0) AS credit_micro,
       SUM(status = 'unmatched') AS unmatched, SUM(status = 'ignored') AS ignored, COUNT(*) AS all_n
     FROM payments`
  ).get();
  for (const k of Object.keys(totals)) totals[k] = Number(totals[k]) || 0;
  const sepay = {
    webhook: !!process.env.SEPAY_WEBHOOK_KEY,
    account: !!(process.env.SEPAY_ACCOUNT_NUMBER || '').trim(),
    bank: process.env.SEPAY_BANK || '',
  };
  return json({ payments, total, page, size, totals, sepay, webhook: `${(process.env.NEXTAUTH_URL || '').replace(/\/+$/, '')}/api/sepay/webhook` });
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

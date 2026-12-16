import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { adminAdjust, fromCredit } from '@/server/billing';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req, { params }) => {
  await requireAdmin();
  const { id } = await params;
  const db = getDb();
  const other = db.prepare(
    "SELECT * FROM ledger WHERE user_id = ? AND kind != 'charge' ORDER BY id DESC LIMIT 200"
  ).all(Number(id));
  // Phí dịch gộp 1 dòng cho mỗi tài liệu (job), không liệt kê từng trang.
  const charges = db.prepare(
    `SELECT 'job-' || l.job_id AS id, 'charge' AS kind, l.job_id, j.file_name, j.kind AS job_kind,
            SUM(l.amount_micro) AS amount_micro, COUNT(*) AS units_charged, MAX(l.id) AS last_id,
            MAX(l.created_at) AS created_at, j.input_tokens, j.output_tokens, j.units_total
     FROM ledger l LEFT JOIN jobs j ON j.id = l.job_id
     WHERE l.user_id = ? AND l.kind = 'charge' GROUP BY l.job_id ORDER BY last_id DESC LIMIT 200`
  ).all(Number(id));
  const ledger = [...other.map(l => ({ ...l, last_id: l.id })), ...charges]
    .sort((a, b) => b.last_id - a.last_id).slice(0, 200);
  return json({ ledger });
});

/** body: { action: 'adjust', credit: 5, note } | { action: 'block' | 'unblock' } */
export const POST = handler(async (req, { params }) => {
  const admin = await requireAdmin();
  const { id } = await params;
  const body = await req.json();
  if (body.action === 'adjust') {
    const amount = fromCredit(body.credit);
    try {
      const balance = adminAdjust(Number(id), amount, String(body.note || '').slice(0, 300), admin.email);
      return json({ ok: true, balance_micro: balance });
    } catch (err) {
      return json({ error: err.message }, 400);
    }
  }
  if (body.action === 'block' || body.action === 'unblock') {
    getDb().prepare('UPDATE users SET is_blocked = ? WHERE id = ?').run(body.action === 'block' ? 1 : 0, Number(id));
    return json({ ok: true });
  }
  return json({ error: 'Hành động không hợp lệ' }, 400);
});

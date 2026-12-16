import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { adminAdjust, fromCredit } from '@/server/billing';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req, { params }) => {
  await requireAdmin();
  const { id } = await params;
  const ledger = getDb().prepare(
    'SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 200'
  ).all(Number(id));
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

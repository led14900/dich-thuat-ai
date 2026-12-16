import { handler, requireAdmin, json } from '@/server/session';
import { getDb, setSetting } from '@/server/db';

export const dynamic = 'force-dynamic';
const KEYS = ['signup_bonus_micro', 'vnd_per_credit', 'max_upload_mb', 'max_pdf_pages', 'topup_min_vnd', 'market_vnd_per_usd', 'result_ttl_hours'];

export const GET = handler(async () => {
  await requireAdmin();
  const rows = getDb().prepare('SELECT key, value FROM settings').all();
  return json({ settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
});

export const POST = handler(async (req) => {
  await requireAdmin();
  const body = await req.json();
  for (const k of KEYS) {
    if (body[k] === undefined) continue;
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < 0) return json({ error: `Giá trị ${k} không hợp lệ` }, 400);
    setSetting(k, Math.round(n));
  }
  return json({ ok: true });
});

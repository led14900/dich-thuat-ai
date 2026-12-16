import { handler, requireAdmin, json } from '@/server/session';
import { getDb, setSetting, tx } from '@/server/db';

export const dynamic = 'force-dynamic';
// Giá trị nhỏ nhất của từng cài đặt. Chỉ credit tặng và mức nạp tối thiểu được để 0;
// các mục khác nơi dùng coi 0 là "chưa đặt" và tự lấy mặc định, nên không cho lưu 0.
const MIN = {
  signup_bonus_micro: 0,
  vnd_per_credit: 1,
  max_upload_mb: 1,
  max_pdf_pages: 1,
  topup_min_vnd: 0,
  market_vnd_per_usd: 1,
  result_ttl_hours: 1,
};

export const GET = handler(async () => {
  await requireAdmin();
  const rows = getDb().prepare('SELECT key, value FROM settings').all();
  return json({ settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
});

export const POST = handler(async (req) => {
  await requireAdmin();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  // Kiểm tra hết rồi mới ghi, ghi tất cả trong một transaction: không lưu dở một nửa.
  const changes = [];
  for (const [k, min] of Object.entries(MIN)) {
    if (body[k] === undefined) continue;
    // Number('') / Number(null) / Number(false) đều ra 0, Number(true) ra 1: ô bị xoá trống không được lặng lẽ lưu thành 0.
    const v = body[k];
    if (v === null || typeof v === 'boolean' || (typeof v === 'string' && !v.trim()) || (typeof v !== 'string' && typeof v !== 'number')) {
      return json({ error: `Giá trị ${k} không hợp lệ (tối thiểu ${min})` }, 400);
    }
    const n = Math.round(Number(v));
    if (!Number.isSafeInteger(n) || n < min) return json({ error: `Giá trị ${k} không hợp lệ (tối thiểu ${min})` }, 400);
    changes.push([k, n]);
  }
  tx(() => { for (const [k, n] of changes) setSetting(k, n); });
  return json({ ok: true });
});

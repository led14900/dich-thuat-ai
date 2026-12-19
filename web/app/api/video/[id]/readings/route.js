import { handler, requireUser, json } from '@/server/session';
import { getVideoJobForUser, submitReadings } from '@/server/video';

export const dynamic = 'force-dynamic';

/** Người dùng duyệt cách đọc từ khó (Giọng Việt tự nhiên VieNeu): { part: n, readings: [{term, say}] }. */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, false);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const body = await req.json().catch(() => null);
  const n = Number(body?.part);
  if (!Number.isSafeInteger(n) || n < 0 || !Array.isArray(body?.readings)) return json({ error: 'Dữ liệu không hợp lệ.' }, 400);
  const ok = submitReadings(row.id, n, body.readings);
  if (!ok) return json({ error: 'Phần này đã qua bước duyệt cách đọc.' }, 409);
  return json({ ok: true });
});

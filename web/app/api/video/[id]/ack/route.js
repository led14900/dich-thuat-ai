import { handler, requireUser, json } from '@/server/session';
import { getVideoJobForUser, ackPart, ackAll } from '@/server/video';

export const dynamic = 'force-dynamic';

/**
 * Trình duyệt đã lưu kết quả vào IndexedDB: máy chủ xoá ngay.
 *  { part: n } — xoá phụ đề và file của phần n.   {} — xoá tất cả (job còn chạy thì xoá các phần đã xong).
 */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, false);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const body = await req.json().catch(() => ({}));
  if (body && body.part !== undefined && body.part !== null) {
    const n = Number(body.part);
    if (!Number.isSafeInteger(n) || n < 0) return json({ error: 'Phần không hợp lệ.' }, 400);
    return json({ ok: true, deleted: ackPart(row.id, n) });
  }
  return json({ ok: true, purged: ackAll(row.id) });
});

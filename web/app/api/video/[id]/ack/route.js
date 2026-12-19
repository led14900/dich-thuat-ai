import { handler, requireUser, json, readJson, intParam } from '@/server/session';
import { getVideoJobForUser, ackPart, ackAll } from '@/server/video';

export const dynamic = 'force-dynamic';

/**
 * Trình duyệt đã lưu kết quả vào IndexedDB: máy chủ xoá ngay.
 *  { part: n } — xoá phụ đề và file của phần n.   { all: true } — xoá tất cả (job còn chạy thì xoá các phần đã xong).
 *  Body khác (hỏng, thiếu trường) bị từ chối: không xoá nhầm phần trình duyệt chưa lưu.
 */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, false);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const body = await readJson(req, 4096);
  if (body && typeof body === 'object' && body.part !== undefined) {
    const n = intParam(body.part);
    if (n === null) return json({ error: 'Phần không hợp lệ.' }, 400);
    return json({ ok: true, deleted: ackPart(row.id, n) });
  }
  if (body?.all === true) return json({ ok: true, purged: ackAll(row.id) });
  return json({ error: 'Yêu cầu không hợp lệ' }, 400);
});

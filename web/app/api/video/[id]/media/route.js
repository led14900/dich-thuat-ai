import { handler, requireUser, json } from '@/server/session';
import { getVideoJobForUser, mediaResponse } from '@/server/video';

export const dynamic = 'force-dynamic';

/** Video .mp4 đã ghép tiếng thuyết minh và phụ đề mềm (giọng AI): ?part=n file của phần n (mốc từ 0); không có part: file trọn bộ. Có Range. */
export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, u.isAdmin);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  return mediaResponse(req, row, 'video');
});

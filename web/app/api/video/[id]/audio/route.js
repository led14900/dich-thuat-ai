import { handler, requireUser, json } from '@/server/session';
import { getVideoJobForUser, mediaResponse } from '@/server/video';

export const dynamic = 'force-dynamic';

/**
 * Âm thanh thuyết minh .m4a (giọng AI) của phần ?part=n (mốc từ 0). Có Range.
 * ?track=voice: chỉ giọng thuyết minh; ?track=bg: nhạc nền/tiếng gốc (trình duyệt tự trộn để chỉnh âm lượng).
 */
export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, u.isAdmin);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const track = new URL(req.url).searchParams.get('track');
  return mediaResponse(req, row, track === 'voice' || track === 'bg' ? track : 'audio');
});

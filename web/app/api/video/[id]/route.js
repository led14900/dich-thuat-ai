import { handler, requireUser, json, intParam } from '@/server/session';
import { getDb } from '@/server/db';
import { purgeJob } from '@/server/retention';
import { getVideoJobForUser, jobView } from '@/server/video';

export const dynamic = 'force-dynamic';

/** { job, cues? }. ?from_part=k: chỉ trả cues của các phần đã xong có n ≥ k. */
export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, u.isAdmin);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const fp = new URL(req.url).searchParams.get('from_part');
  const k = fp === null ? 0 : intParam(fp);
  if (k === null) return json({ error: 'from_part không hợp lệ' }, 400);
  const view = jobView(row, { fromPart: k });
  return json({ ...view, now: new Date().toISOString(), viewer_id: u.id, is_owner: row.user_id === u.id });
});

/** Xoá khỏi danh sách: xoá kết quả còn trên máy chủ, ẩn job (giữ dòng để đối soát credit). */
export const DELETE = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, false);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  if (row.status === 'queued' || row.status === 'running') return json({ error: 'Video đang xử lý, hãy huỷ trước khi xoá.' }, 400);
  if (!purgeJob(row.id)) return json({ error: 'Video đang xử lý, hãy huỷ trước khi xoá.' }, 409);
  getDb().prepare("UPDATE jobs SET hidden_at = datetime('now') WHERE id = ? AND user_id = ?").run(row.id, u.id);
  return json({ ok: true });
});

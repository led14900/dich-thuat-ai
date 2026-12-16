import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';

export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  if (job.status === 'queued') {
    getDb().prepare("UPDATE jobs SET status = 'cancelled', finished_at = datetime('now'), error = 'Đã huỷ trước khi dịch.' WHERE id = ? AND status = 'queued'").run(job.id);
  } else if (job.status === 'running') {
    getDb().prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(job.id);
  }
  return json({ ok: true });
});

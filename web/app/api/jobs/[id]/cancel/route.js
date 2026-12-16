import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { tx } from '@/server/db';

export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  // Một transaction: worker có thể vừa nhận job (queued → running) giữa lúc đọc và lúc ghi.
  const status = tx((d) => {
    const q = d.prepare("UPDATE jobs SET status = 'cancelled', finished_at = datetime('now'), error = 'Đã huỷ trước khi dịch.' WHERE id = ? AND status = 'queued'").run(job.id);
    if (Number(q.changes) === 1) return 'cancelled';
    d.prepare("UPDATE jobs SET cancel_requested = 1 WHERE id = ? AND status = 'running'").run(job.id);
    return d.prepare('SELECT status FROM jobs WHERE id = ?').get(job.id).status;
  });
  return json({ ok: true, status });
});

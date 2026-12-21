import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { tx } from '@/server/db';
import { deleteSource } from '@/server/retention';

export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  // Một transaction: worker có thể vừa nhận job (queued → running) giữa lúc đọc và lúc ghi.
  const status = tx((d) => {
    // Job "Dịch tiếp" đang chờ đã có trang xong (file Word/Markdown cũ đã bị xoá khi bấm Dịch tiếp):
    // để worker nhận, thấy lệnh huỷ và dựng lại file cho phần đã dịch, không huỷ thẳng ở đây.
    const hasDone = d.prepare("SELECT 1 FROM job_units WHERE job_id = ? AND status = 'done' LIMIT 1").get(job.id);
    if (!hasDone) {
      const q = d.prepare("UPDATE jobs SET status = 'cancelled', finished_at = datetime('now'), error = 'Đã huỷ trước khi dịch.' WHERE id = ? AND status = 'queued'").run(job.id);
      if (Number(q.changes) === 1) return 'cancelled';
    }
    d.prepare("UPDATE jobs SET cancel_requested = 1 WHERE id = ? AND status IN ('queued', 'running')").run(job.id);
    return d.prepare('SELECT status FROM jobs WHERE id = ?').get(job.id).status;
  });
  // Video không "Dịch tiếp" được nên file tải lên hết tác dụng ngay (tài liệu thì giữ để dịch tiếp).
  if (job.kind === 'video' && status === 'cancelled') {
    try { deleteSource(job.id); } catch (e) { console.warn(`[jobs] job #${job.id} chưa xoá được file gốc:`, e.message); }
  }
  return json({ ok: true, status });
});

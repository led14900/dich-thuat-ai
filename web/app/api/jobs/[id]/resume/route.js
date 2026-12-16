import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';

/** Dịch tiếp phần còn lại sau khi hết credit / huỷ / lỗi hệ thống. Trang đã dịch không bị tính lại. */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  if (!['out_of_credit', 'cancelled', 'failed'].includes(job.status)) return json({ error: 'Job này không cần dịch tiếp' }, 400);
  if (job.content_purged_at) return json({ error: 'Tài liệu đã được xoá khỏi máy chủ. Hãy tải file lên để dịch lại.' }, 410);
  const d = getDb();
  const remaining = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status != 'done'").get(job.id).n;
  // Mọi phần đã dịch xong (lỗi chỉ ở bước dựng file) thì chỉ tạo lại file, không tốn credit.
  if (remaining > 0 && u.balance_micro <= 0) return json({ error: 'Số dư credit đã hết. Vui lòng nạp thêm.' }, 400);
  d.prepare("UPDATE job_units SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").run(job.id);
  const failedFixed = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status = 'pending'").get(job.id).n;
  d.prepare(
    `UPDATE jobs SET status = 'queued', cancel_requested = 0, error = NULL, finished_at = NULL,
       units_done = units_total - ? WHERE id = ?`
  ).run(failedFixed, job.id);
  return json({ ok: true });
});

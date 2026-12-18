import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { resumeJob } from '@/server/resume';

/** Dịch tiếp phần còn lại sau khi hết credit / huỷ / lỗi hệ thống. Trang đã dịch không bị tính lại. */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  const r = resumeJob(job.id);
  if (r) return json({ error: r.error }, r.code);
  return json({ ok: true });
});

import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';
import { purgeJob } from '@/server/retention';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  const units = getDb().prepare(
    `SELECT idx, status, markdown, sections_json, input_tokens, output_tokens, cost_micro, error
     FROM job_units WHERE job_id = ? ORDER BY idx`
  ).all(job.id);
  // now: giờ máy chủ, để trình duyệt tính thời gian đã chạy mà không lệ thuộc đồng hồ máy người dùng.
  return json({ job, units, now: new Date().toISOString(), viewer_id: u.id, is_owner: job.user_id === u.id });
});

/**
 * Người dùng xoá tài liệu khỏi "Tài liệu gần đây": xoá nội dung còn trên máy chủ rồi ẩn khỏi danh sách.
 * Dòng job vẫn giữ để lịch sử credit và trang quản trị đối soát được.
 */
export const DELETE = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, false);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  if (job.status === 'queued' || job.status === 'running') return json({ error: 'Tài liệu đang dịch, hãy huỷ trước khi xoá.' }, 400);
  if (!purgeJob(job.id)) return json({ error: 'Tài liệu đang dịch, hãy huỷ trước khi xoá.' }, 409);
  getDb().prepare("UPDATE jobs SET hidden_at = datetime('now') WHERE id = ? AND user_id = ?").run(job.id, u.id);
  return json({ ok: true });
});

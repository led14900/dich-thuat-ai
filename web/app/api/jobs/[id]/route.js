import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';
import { purgeJob } from '@/server/retention';
import { parseIdxRanges } from '@/server/delta';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  // ?known=0-9,12: trang job đang dịch đã có bản dịch của các trang này. Trang đã xong không đổi nội dung nữa
  // (Dịch tiếp chỉ đưa trang lỗi/chưa dịch về hàng đợi; máy chủ xoá nội dung thì content_purged_at được đặt),
  // nên chỉ gửi lại phần đổi: tránh tải lại toàn bộ Markdown mỗi khi xong thêm một trang ở tài liệu dài.
  // Trang bỏ qua có same: 1 (không có markdown/sections_json). Không có known thì trả đầy đủ như trước.
  const known = job.content_purged_at ? new Set() : parseIdxRanges(new URL(req.url).searchParams.get('known'), job.units_total);
  // Chữ của trang đã có ở trình duyệt thì không đọc khỏi SQLite: tài liệu vài trăm trang đọc hết mỗi lượt là chặn cả tiến trình web.
  const text = getDb().prepare('SELECT markdown, sections_json FROM job_units WHERE job_id = ? AND idx = ?');
  const units = getDb().prepare(
    `SELECT idx, status, input_tokens, output_tokens, cost_micro, error
     FROM job_units WHERE job_id = ? ORDER BY idx`
  ).all(job.id).map(x => (x.status === 'done' && known.has(x.idx)
    ? { ...x, same: 1 }
    : { ...x, markdown: null, sections_json: null, ...text.get(job.id, x.idx) }));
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

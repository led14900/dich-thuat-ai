import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { purgeJob } from '@/server/retention';

export const dynamic = 'force-dynamic';

/**
 * Xoá nội dung job khỏi máy chủ.
 *  { reason: 'saved' }  — trình duyệt đã lưu bản dịch vào IndexedDB. Chỉ xoá khi job đã xong
 *                         (job dừng giữa chừng còn cần dữ liệu để "Dịch tiếp").
 *  { reason: 'delete' } — người dùng bấm xoá: xoá luôn (trừ khi đang dịch).
 * Chỉ chủ tài khoản được gọi.
 */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, false);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  const body = await req.json().catch(() => null);
  const reason = body && body.reason;
  // Xoá là không lấy lại được: yêu cầu sai hoặc thiếu lý do thì từ chối, không mặc định xoá.
  if (reason !== 'saved' && reason !== 'delete') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  if (job.status === 'queued' || job.status === 'running') return json({ error: 'Tài liệu đang dịch, hãy huỷ trước khi xoá.' }, 400);
  if (reason === 'saved' && job.status !== 'done') return json({ ok: true, purged: false });
  // purgeJob kiểm tra lại trạng thái trong transaction (phòng khi vừa bấm "Dịch tiếp" ở tab khác).
  if (!purgeJob(job.id)) return json({ error: 'Tài liệu đang dịch, hãy huỷ trước khi xoá.' }, 409);
  return json({ ok: true, purged: true });
});

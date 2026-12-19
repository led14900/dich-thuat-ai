import { handler, requireUser, json } from '@/server/session';
import { tx } from '@/server/db';
import { deleteSource } from '@/server/retention';
import { getVideoJobForUser } from '@/server/video';

export const dynamic = 'force-dynamic';

/** Huỷ: job chưa chạy thì huỷ ngay; đang chạy thì worker dừng, chỉ tính tiền các phần đã xong. */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const row = getVideoJobForUser(Number(id), u.id, u.isAdmin);
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  const status = tx((d) => {
    const q = d.prepare("UPDATE jobs SET status = 'cancelled', finished_at = datetime('now'), error = 'Đã huỷ trước khi xử lý.' WHERE id = ? AND status = 'queued'").run(row.id);
    if (Number(q.changes) !== 1) d.prepare("UPDATE jobs SET cancel_requested = 1 WHERE id = ? AND status = 'running'").run(row.id);
    return d.prepare('SELECT status FROM jobs WHERE id = ?').get(row.id).status;
  });
  // Huỷ trước khi chạy: file tải lên không còn cần, xoá ngay (worker không nhận job này nữa).
  if (status === 'cancelled') { try { deleteSource(row.id); } catch (e) { console.warn(`[video] job #${row.id} chưa xoá được file gốc:`, e.message); } }
  return json({ ok: true, status: status === 'cancelled' ? 'canceled' : status });
});

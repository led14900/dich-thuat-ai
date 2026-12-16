import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

/**
 * Bản gọn của /api/jobs/[id] để trang job hỏi liên tục (~0,7 giây) trong lúc dịch:
 * tiến độ + chữ AI đang trả về của các trang đang chạy. Không gửi lại bản dịch đã xong.
 */
export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  const running = getDb().prepare(
    `SELECT idx, live_stage, live_text FROM job_units
     WHERE job_id = ? AND status = 'running' ORDER BY idx`
  ).all(job.id);
  const { status, units_done, units_total, cost_micro, input_tokens, output_tokens, cancel_requested, started_at } = job;
  return json({
    job: { status, units_done, units_total, cost_micro, input_tokens, output_tokens, cancel_requested, started_at },
    running,
    now: new Date().toISOString(),
  });
});

import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { getDb } from '@/server/db';
import { parseHave, liveDelta } from '@/server/delta';

export const dynamic = 'force-dynamic';

/**
 * Bản gọn của /api/jobs/[id] để trang job hỏi liên tục (~1,5 giây) trong lúc dịch:
 * tiến độ + chữ AI đang trả về của các trang đang chạy. Không gửi lại bản dịch đã xong.
 * ?have=idx.live_id.độ_dài: trình duyệt đã có phần đầu của chữ hiện dần, chỉ gửi phần mới (live_from).
 * Không có have (hoặc lượt ghi đã đổi) thì gửi cả chữ như trước.
 */
export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  const have = parseHave(new URL(req.url).searchParams.get('have'));
  const running = getDb().prepare(
    `SELECT idx, live_stage, live_text, live_id FROM job_units
     WHERE job_id = ? AND status = 'running' ORDER BY idx`
  ).all(job.id).map(r => liveDelta(r, have));
  const { status, units_done, units_failed, units_total, cost_micro, input_tokens, output_tokens, cancel_requested, started_at } = job;
  return json({
    job: { status, units_done, units_failed, units_total, cost_micro, input_tokens, output_tokens, cancel_requested, started_at },
    running,
    now: new Date().toISOString(),
  });
});

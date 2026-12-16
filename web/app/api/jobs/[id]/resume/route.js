import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import fs from 'fs';
import path from 'path';
import { tx, jobDir } from '@/server/db';

/** Dịch tiếp phần còn lại sau khi hết credit / huỷ / lỗi hệ thống. Trang đã dịch không bị tính lại. */
export const POST = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  // Kiểm tra và chuyển trạng thái trong một transaction: không đụng độ với purge, huỷ, hay bấm hai lần.
  const r = tx((d) => {
    const cur = d.prepare('SELECT status, content_purged_at, user_id FROM jobs WHERE id = ?').get(job.id);
    if (!['out_of_credit', 'cancelled', 'failed'].includes(cur.status)) return { error: 'Job này không cần dịch tiếp', code: 400 };
    if (cur.content_purged_at) return { error: 'Tài liệu đã được xoá khỏi máy chủ. Hãy tải file lên để dịch lại.', code: 410 };
    // Số dư của CHỦ job (worker trừ tiền tài khoản này), không phải của người bấm (admin có thể bấm hộ).
    const owner = d.prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(cur.user_id);
    if (owner.is_blocked) return { error: 'Tài khoản đang bị khoá.', code: 400 };
    const remaining = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status != 'done'").get(job.id).n;
    // Mọi phần đã dịch xong (lỗi chỉ ở bước dựng file) thì chỉ tạo lại file, không tốn credit.
    if (remaining > 0 && owner.balance_micro <= 0) return { error: 'Số dư credit đã hết. Vui lòng nạp thêm.', code: 400 };
    // File Word/Markdown cũ không còn đúng tiến độ: xoá TRƯỚC khi đưa lại hàng đợi. Xoá sau commit thì worker
    // có thể đã dựng xong file mới (chỉ tạo lại file thì chỉ mất vài mili giây) và bị xoá nhầm.
    for (const f of ['ban-dich.docx', 'ban-dich.md']) fs.rmSync(path.join(jobDir(job.id), f), { force: true });
    d.prepare("UPDATE job_units SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").run(job.id);
    const failedFixed = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status = 'pending'").get(job.id).n;
    d.prepare(
      `UPDATE jobs SET status = 'queued', cancel_requested = 0, error = NULL, finished_at = NULL,
         units_done = units_total - ? WHERE id = ?`
    ).run(failedFixed, job.id);
    return null;
  });
  if (r) return json({ error: r.error }, r.code);
  return json({ ok: true });
});

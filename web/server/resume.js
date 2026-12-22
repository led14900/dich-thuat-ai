/**
 * resume.js — "Dịch tiếp" phần còn lại sau khi hết credit / huỷ / lỗi hệ thống. Trang đã dịch không bị tính lại.
 */
const fs = require('fs');
const path = require('path');
const { tx, jobDir } = require('./db');
const { MAX_ACTIVE_JOBS, HELD_MESSAGE } = require('./ingest');
const { reservedMicro } = require('./billing');

/** Trả null khi đã đưa job lại hàng đợi, hoặc { error, code } để route trả lỗi. */
function resumeJob(jobId) {
  // Kiểm tra và chuyển trạng thái trong một transaction: không đụng độ với purge, huỷ, hay bấm hai lần.
  return tx((d) => {
    const cur = d.prepare('SELECT status, content_purged_at, user_id, kind FROM jobs WHERE id = ?').get(jobId);
    if (!cur) return { error: 'Không tìm thấy', code: 404 };
    // Lồng tiếng video không có "Dịch tiếp": file gốc đã xoá khi job kết thúc.
    if (cur.kind === 'video') return { error: 'Video không dịch tiếp được. Hãy tạo video mới.', code: 400 };
    if (!['out_of_credit', 'cancelled', 'failed'].includes(cur.status)) return { error: 'Job này không cần dịch tiếp', code: 400 };
    if (cur.content_purged_at) return { error: 'Tài liệu đã được xoá khỏi máy chủ. Hãy tải file lên để dịch lại.', code: 410 };
    // Số dư của CHỦ job (worker trừ tiền tài khoản này), không phải của người bấm (admin có thể bấm hộ).
    const owner = d.prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(cur.user_id);
    if (owner.is_blocked) return { error: 'Tài khoản đang bị khoá.', code: 400 };
    const remaining = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status != 'done'").get(jobId).n;
    // Mọi phần đã dịch xong (lỗi chỉ ở bước dựng file) thì chỉ tạo lại file, không tốn credit.
    if (remaining > 0 && owner.balance_micro <= 0) return { error: 'Số dư credit đã hết. Vui lòng nạp thêm.', code: 400 };
    if (remaining > 0 && owner.balance_micro <= reservedMicro(d, cur.user_id)) return { error: HELD_MESSAGE, code: 400 };
    // Cùng hạn mức như khi tạo mới: chủ tài khoản tối đa MAX_ACTIVE_JOBS tài liệu đang chờ/đang dịch.
    // Chỉ dựng lại file (remaining = 0) thì chỉ mất vài mili giây, không tính.
    if (remaining > 0) {
      const { n } = d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(cur.user_id);
      if (n >= MAX_ACTIVE_JOBS) {
        return { error: `Bạn đang có ${n} tài liệu chờ dịch. Đợi bớt rồi bấm Dịch tiếp (tối đa ${MAX_ACTIVE_JOBS}).`, code: 429 };
      }
    }
    // File Word/Markdown cũ không còn đúng tiến độ: xoá TRƯỚC khi đưa lại hàng đợi. Xoá sau commit thì worker
    // có thể đã dựng xong file mới (chỉ tạo lại file thì chỉ mất vài mili giây) và bị xoá nhầm.
    for (const f of ['ban-dich.docx', 'ban-dich.md']) fs.rmSync(path.join(jobDir(jobId), f), { force: true });
    d.prepare("UPDATE job_units SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").run(jobId);
    const failedFixed = d.prepare("SELECT COUNT(*) AS n FROM job_units WHERE job_id = ? AND status = 'pending'").get(jobId).n;
    d.prepare(
      `UPDATE jobs SET status = 'queued', cancel_requested = 0, error = NULL, finished_at = NULL,
         queued_at = datetime('now'), units_done = units_total - ?, units_failed = 0 WHERE id = ?`
    ).run(failedFixed, jobId);
    return null;
  });
}

module.exports = { resumeJob };

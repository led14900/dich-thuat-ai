/**
 * Máy chủ không giữ tài liệu lâu:
 *  - File gốc (và chữ trích từ file gốc) xoá ngay khi job dịch xong.
 *  - Bản dịch giữ tạm tới khi trình duyệt của chủ tài khoản tải về lưu vào IndexedDB
 *    (POST /api/jobs/[id]/purge) rồi xoá. Không ai mở lại thì xoá sau result_ttl_hours.
 *  - Job dừng giữa chừng (hết credit / huỷ / lỗi) giữ file gốc để "Dịch tiếp", cũng chỉ tới hạn đó.
 * Chỉ giữ thông tin tính tiền: tên file, số trang, token, credit.
 */
const fs = require('fs');
const path = require('path');
const { getDb, jobDir, getSetting } = require('./db');

/** Xoá file gốc và chữ trích ra từ nó. */
function deleteSource(jobId) {
  const dir = jobDir(jobId);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) if (f.startsWith('source')) fs.rmSync(path.join(dir, f), { force: true });
  }
  const d = getDb();
  d.prepare('UPDATE job_units SET source_text = NULL WHERE job_id = ?').run(jobId);
  d.prepare("UPDATE jobs SET source_deleted_at = COALESCE(source_deleted_at, datetime('now')) WHERE id = ?").run(jobId);
}

/** Xoá mọi nội dung của job trên máy chủ: file gốc, file Word/Markdown, bản dịch từng trang. */
function purgeJob(jobId) {
  deleteSource(jobId);
  fs.rmSync(jobDir(jobId), { recursive: true, force: true });
  const d = getDb();
  d.prepare('UPDATE job_units SET markdown = NULL, sections_json = NULL, live_text = NULL, live_stage = NULL WHERE job_id = ?').run(jobId);
  d.prepare("UPDATE jobs SET content_purged_at = COALESCE(content_purged_at, datetime('now')) WHERE id = ?").run(jobId);
}

/** Chạy định kỳ trong worker. Trả về số job đã dọn. */
function sweep() {
  const d = getDb();
  const ttl = Math.max(1, Number(getSetting('result_ttl_hours')) || 24);
  // Job xong mà còn file gốc (VD dữ liệu từ bản cũ): xoá file gốc ngay.
  for (const j of d.prepare("SELECT id FROM jobs WHERE status = 'done' AND source_deleted_at IS NULL").all()) deleteSource(j.id);
  const old = d.prepare(
    `SELECT id FROM jobs WHERE status NOT IN ('queued', 'running') AND content_purged_at IS NULL
       AND finished_at IS NOT NULL AND finished_at < datetime('now', ?)`
  ).all(`-${ttl} hours`);
  for (const j of old) purgeJob(j.id);
  return old.length;
}

module.exports = { deleteSource, purgeJob, sweep };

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
const { getDb, tx, jobDir, getSetting, DATA_DIR } = require('./db');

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

/**
 * Xoá mọi nội dung của job trên máy chủ: file gốc, file Word/Markdown, bản dịch từng trang.
 * Đánh dấu content_purged_at có điều kiện trong cùng transaction: job đang/đã được đưa lại
 * hàng đợi (Dịch tiếp) thì không xoá. Trả về true nếu đã xoá.
 */
function purgeJob(jobId) {
  const ok = tx((d) => {
    const r = d.prepare(
      `UPDATE jobs SET content_purged_at = COALESCE(content_purged_at, datetime('now')),
         source_deleted_at = COALESCE(source_deleted_at, datetime('now'))
       WHERE id = ? AND status NOT IN ('queued', 'running')`
    ).run(jobId);
    if (Number(r.changes) !== 1) return false;
    // Lỗi từng trang cũng có thể lặp lại một phần nội dung tài liệu: xoá luôn.
    d.prepare(
      `UPDATE job_units SET source_text = NULL, markdown = NULL, sections_json = NULL,
         live_text = NULL, live_stage = NULL, error = NULL WHERE job_id = ?`
    ).run(jobId);
    return true;
  });
  // Database đã ghi "đã xoá" nên Dịch tiếp bị chặn; giờ mới xoá file. Lỡ chết giữa chừng thì sweep dọn nốt.
  if (ok) fs.rmSync(jobDir(jobId), { recursive: true, force: true });
  return ok;
}

/**
 * Dọn thư mục trong data/jobs không còn cần: job đã xoá nội dung (xoá file bị dở),
 * hoặc không có dòng job nào và đã cũ hơn 1 giờ (tạo job hỏng giữa chừng). Thư mục
 * không có job nhưng còn mới thì để yên: có thể là job đang được tạo (file ghi trước khi commit).
 */
function cleanupDirs() {
  const root = path.join(DATA_DIR, 'jobs');
  if (!fs.existsSync(root)) return 0;
  const get = getDb().prepare('SELECT content_purged_at FROM jobs WHERE id = ?');
  let n = 0;
  for (const name of fs.readdirSync(root)) {
    if (!/^\d+$/.test(name)) continue;
    const full = path.join(root, name);
    const job = get.get(Number(name));
    let remove = false;
    if (job) remove = !!job.content_purged_at;
    else {
      try { remove = Date.now() - fs.statSync(full).mtimeMs > 3600_000; } catch { remove = false; }
    }
    if (remove) { fs.rmSync(full, { recursive: true, force: true }); n++; }
  }
  return n;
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
  let n = 0;
  for (const j of old) if (purgeJob(j.id)) n++;
  cleanupDirs();
  return n;
}

module.exports = { deleteSource, purgeJob, sweep, cleanupDirs };

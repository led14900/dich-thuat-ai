/**
 * Máy chủ không giữ tài liệu lâu:
 *  - File gốc (và chữ trích từ file gốc) xoá ngay khi job dịch xong.
 *  - Bản dịch giữ tạm tới khi trình duyệt của chủ tài khoản tải về lưu vào IndexedDB
 *    (POST /api/jobs/[id]/purge) rồi xoá. Không ai mở lại thì xoá sau result_ttl_hours.
 *  - Job dừng giữa chừng (hết credit / huỷ / lỗi) giữ file gốc để "Dịch tiếp", cũng chỉ tới hạn đó.
 *  - Lồng tiếng video: phụ đề và file kết quả từng phần giữ tới khi trình duyệt ack (server/video.js ackPart)
 *    hoặc tới video_result_ttl_hours (mặc định 2 giờ); không giữ file trọn bộ; file tải lên/tải từ YouTube và file trung gian xoá ngay khi worker xử lý xong.
 * Chỉ giữ thông tin tính tiền: tên file, số trang, token, credit.
 */
const fs = require('fs');
const path = require('path');
const { getDb, tx, jobDir, getSetting, DATA_DIR } = require('./db');

/** Xoá file gốc, chữ trích ra từ nó và bảng thuật ngữ khách nhập. */
function deleteSource(jobId) {
  const dir = jobDir(jobId);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) if (f.startsWith('source')) fs.rmSync(path.join(dir, f), { force: true });
  }
  // Xoá file trước rồi mới đánh dấu: lỗi giữa chừng thì source_deleted_at còn NULL và sweep thử lại.
  // Hai câu UPDATE trong một transaction để database không lệch (chữ đã xoá mà chưa đánh dấu, hay ngược lại).
  tx((d) => {
    d.prepare('UPDATE job_units SET source_text = NULL WHERE job_id = ?').run(jobId);
    d.prepare("UPDATE jobs SET source_deleted_at = COALESCE(source_deleted_at, datetime('now')), glossary_json = NULL WHERE id = ?").run(jobId);
  });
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
         source_deleted_at = COALESCE(source_deleted_at, datetime('now')), glossary_json = NULL
       WHERE id = ? AND status NOT IN ('queued', 'running')`
    ).run(jobId);
    if (Number(r.changes) !== 1) return false;
    // Lỗi từng trang cũng có thể lặp lại một phần nội dung tài liệu: xoá luôn.
    d.prepare(
      `UPDATE job_units SET source_text = NULL, markdown = NULL, sections_json = NULL,
         live_text = NULL, live_stage = NULL, error = NULL WHERE job_id = ?`
    ).run(jobId);
    // Lồng tiếng video: phụ đề từng phần; file phần nằm trong jobDir, xoá cùng thư mục bên dưới.
    d.prepare(
      `UPDATE video_parts SET cues_json = NULL, readings_json = NULL, has_audio = 0, has_video = 0, has_stems = 0,
         acked_at = COALESCE(acked_at, datetime('now')) WHERE job_id = ?`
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
  let n = cleanupTmp();
  const root = path.join(DATA_DIR, 'jobs');
  if (!fs.existsSync(root)) return n;
  const get = getDb().prepare('SELECT content_purged_at FROM jobs WHERE id = ?');
  for (const name of fs.readdirSync(root)) {
    if (!/^\d+$/.test(name)) continue;
    // Một thư mục lỗi (quyền, ổ đĩa...) không được chặn việc dọn các thư mục khác.
    try {
      const full = path.join(root, name);
      const job = get.get(Number(name));
      let remove = false;
      if (job) remove = !!job.content_purged_at;
      else {
        try { remove = Date.now() - fs.statSync(full).mtimeMs > 3600_000; } catch { remove = false; }
      }
      if (remove) { fs.rmSync(full, { recursive: true, force: true }); n++; }
    } catch (e) { console.warn(`[retention] không dọn được thư mục job ${name}:`, e.message); }
  }
  return n;
}

/** Thư mục tạm của bước nhận file (data/tmp/dich-*) cũ hơn 1 giờ: tiến trình web chết giữa chừng nên không tự xoá. */
function cleanupTmp() {
  const root = path.join(DATA_DIR, 'tmp');
  if (!fs.existsSync(root)) return 0;
  let n = 0;
  for (const name of fs.readdirSync(root)) {
    try {
      const full = path.join(root, name);
      if (Date.now() - fs.statSync(full).mtimeMs > 3600_000) { fs.rmSync(full, { recursive: true, force: true }); n++; }
    } catch (e) { console.warn(`[retention] không dọn được thư mục tạm ${name}:`, e.message); }
  }
  return n;
}

/** Chạy định kỳ trong worker. Trả về số job đã dọn. */
function sweep() {
  const d = getDb();
  const ttl = Math.max(1, Number(getSetting('result_ttl_hours')) || 24);
  // Lỗi ở một job (file bị khoá, quyền...) chỉ bỏ qua job đó; các job khác vẫn được dọn trong lượt này.
  const each = (rows, fn, what) => {
    for (const j of rows) {
      try { fn(j.id); } catch (e) { console.warn(`[retention] ${what} job #${j.id} lỗi:`, e.message); }
    }
  };
  // Job xong mà còn file gốc (VD dữ liệu từ bản cũ): xoá file gốc ngay.
  each(d.prepare("SELECT id FROM jobs WHERE status = 'done' AND source_deleted_at IS NULL").all(), deleteSource, 'xoá file gốc');
  // Thiếu finished_at (dữ liệu cũ, trạng thái ghi dở) thì tính từ lúc tạo: không job nào được nằm lại vô thời hạn.
  // Video nặng (file âm thanh/video từng phần): hạn riêng, ngắn hơn tài liệu.
  const vttl = Math.min(6, Math.max(1, Number(getSetting('video_result_ttl_hours')) || 2));
  // Video còn chạy mà trình duyệt đã đóng: phần xong quá hạn thì xoá luôn (không chờ cả video xong).
  const stale = d.prepare(
    `SELECT p.job_id AS id, p.n FROM video_parts p JOIN jobs j ON j.id = p.job_id
     WHERE j.status IN ('queued', 'running') AND p.status = 'done' AND p.acked_at IS NULL
       AND COALESCE(p.done_at, j.created_at) < datetime('now', ?)`
  ).all(`-${vttl} hours`);
  for (const p of stale) {
    try { require('./video').ackPart(p.id, p.n); } catch (e) { console.warn(`[retention] xoá phần ${p.n} video #${p.id} lỗi:`, e.message); }
  }
  const old = d.prepare(
    `SELECT id FROM jobs WHERE status NOT IN ('queued', 'running') AND content_purged_at IS NULL
       AND COALESCE(finished_at, created_at) < datetime('now', CASE WHEN kind = 'video' THEN ? ELSE ? END)`
  ).all(`-${vttl} hours`, `-${ttl} hours`);
  let n = 0;
  each(old, (id) => { if (purgeJob(id)) n++; }, 'xoá nội dung');
  try { cleanupDirs(); } catch (e) { console.warn('[retention] dọn thư mục lỗi:', e.message); }
  return n;
}

module.exports = { deleteSource, purgeJob, sweep, cleanupDirs };

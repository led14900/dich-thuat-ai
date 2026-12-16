/**
 * Xoá nội dung MỌI tài liệu đã dịch xong / đã dừng khỏi máy chủ: file gốc, file Word,
 * Markdown, bản dịch từng trang. Giữ thông tin tính tiền (tên file, số trang, token, credit).
 * Tài liệu đang dịch thì bỏ qua.
 *
 *   docker compose exec worker node scripts/purge-all.js          # xem trước, chưa xoá
 *   docker compose exec worker node scripts/purge-all.js --yes    # xoá thật
 */
require('../server/env').loadEnv();
const fs = require('fs');
const path = require('path');
// Chạy từ thư mục khác web/ (VD gốc repo) mà chưa đặt DATA_DIR: vẫn mở đúng web/data, không tạo database rỗng mới.
if (!process.env.DATA_DIR) process.env.DATA_DIR = path.join(__dirname, '..', 'data');
const { getDb, DATA_DIR } = require('../server/db');
const { purgeJob, cleanupDirs } = require('../server/retention');

const yes = process.argv.includes('--yes');
const jobs = getDb().prepare(
  "SELECT id, file_name, status FROM jobs WHERE status NOT IN ('queued', 'running') AND content_purged_at IS NULL ORDER BY id"
).all();
const running = getDb().prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").get().n;

// Worker có thể tạo/xoá file trong lúc đang đếm: file vừa biến mất thì bỏ qua, không dừng script.
function dirSize(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  return entries.reduce((n, e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return n + dirSize(p);
    try { return n + fs.lstatSync(p).size; } catch { return n; }
  }, 0);
}
const mb = (b) => (b / 1024 / 1024).toFixed(1) + ' MB';

console.log(`Tài liệu còn nội dung trên máy chủ: ${jobs.length} (dung lượng thư mục jobs: ${mb(dirSize(path.join(DATA_DIR, 'jobs')))})`);
for (const j of jobs) console.log(`  #${j.id}  ${j.status.padEnd(13)} ${j.file_name}`);
if (running) console.log(`Bỏ qua ${running} tài liệu đang dịch.`);

if (!yes) {
  console.log('\nChưa xoá gì. Chạy lại với --yes để xoá.');
  process.exit(0);
}
// purgeJob kiểm tra lại trạng thái trong transaction: job vừa được "Dịch tiếp" thì bỏ qua.
let n = 0;
for (const j of jobs) if (purgeJob(j.id)) n++;
// Thư mục còn sót: chỉ xoá khi job đã được đánh dấu xoá nội dung, hoặc không có job và đã cũ
// (không xoá thư mục của job vừa tạo hay vừa dịch xong trong lúc script chạy).
cleanupDirs();
const jobsDir = path.join(DATA_DIR, 'jobs');
getDb().exec('VACUUM'); // thu hồi chỗ trống trong file database sau khi xoá chữ (khoá ghi vài giây)
console.log(`\nĐã xoá nội dung ${n} tài liệu. Thư mục jobs còn: ${mb(dirSize(jobsDir))}`);

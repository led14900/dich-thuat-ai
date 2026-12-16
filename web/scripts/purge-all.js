/**
 * Xoá nội dung MỌI tài liệu đã dịch xong / đã dừng khỏi máy chủ: file gốc, file Word,
 * Markdown, bản dịch từng trang. Giữ thông tin tính tiền (tên file, số trang, token, credit).
 * Tài liệu đang dịch thì bỏ qua.
 *
 *   docker compose exec worker node scripts/purge-all.js          # xem trước, chưa xoá
 *   docker compose exec worker node scripts/purge-all.js --yes    # xoá thật
 */
require('../server/env');
const fs = require('fs');
const path = require('path');
const { getDb, DATA_DIR } = require('../server/db');
const { purgeJob } = require('../server/retention');

const yes = process.argv.includes('--yes');
const jobs = getDb().prepare(
  "SELECT id, file_name, status FROM jobs WHERE status NOT IN ('queued', 'running') AND content_purged_at IS NULL ORDER BY id"
).all();
const running = getDb().prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").get().n;

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
    const p = path.join(dir, e.name);
    return n + (e.isDirectory() ? dirSize(p) : fs.statSync(p).size);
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
for (const j of jobs) purgeJob(j.id);
// Thư mục mồ côi (không còn job tương ứng trong database).
const jobsDir = path.join(DATA_DIR, 'jobs');
const active = new Set(getDb().prepare("SELECT id FROM jobs WHERE status IN ('queued', 'running')").all().map(r => String(r.id)));
if (fs.existsSync(jobsDir)) {
  for (const d of fs.readdirSync(jobsDir)) if (!active.has(d)) fs.rmSync(path.join(jobsDir, d), { recursive: true, force: true });
}
getDb().exec('VACUUM'); // thu hồi chỗ trống trong file database sau khi xoá chữ
console.log(`\nĐã xoá nội dung ${jobs.length} tài liệu. Thư mục jobs còn: ${mb(dirSize(jobsDir))}`);

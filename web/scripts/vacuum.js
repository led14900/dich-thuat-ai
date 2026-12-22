/**
 * Dọn dấu vết nội dung đã xoá còn nằm trong phần trống của file database (chạy VACUUM một lần).
 * PHẢI dừng web và worker, sao lưu trước. Lệnh đầy đủ: web/DEPLOY.md, mục "Dọn dữ liệu cũ còn sót".
 *
 *   docker compose run --rm --no-deps worker node scripts/vacuum.js
 */
require('../server/env').loadEnv();
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const file = path.join(dir, 'app.db');

function vacuum() {
  // Không tự tạo database rỗng khi trỏ nhầm thư mục.
  if (!fs.existsSync(file)) throw new Error(`Không thấy ${file}. Kiểm tra lại DATA_DIR.`);
  const size = () => (fs.statSync(file).size / 1024 / 1024).toFixed(1) + ' MB';
  const before = size();
  const db = new DatabaseSync(file);
  try {
    const check = (when) => {
      const r = db.prepare('PRAGMA integrity_check').get().integrity_check;
      if (r !== 'ok') throw new Error(`Database lỗi (${when}): ${r}. Dừng lại, giữ bản sao lưu.`);
    };
    // Rời chế độ WAL chỉ được khi không còn ai mở database: web hoặc worker còn chạy thì báo lỗi ngay.
    db.exec('PRAGMA journal_mode = DELETE;');
    check('trước khi dọn');
    db.exec('VACUUM;');
    check('sau khi dọn');
    db.exec('PRAGMA journal_mode = WAL;');
  } finally { db.close(); }
  return { before, after: size() };
}

if (require.main === module) {
  try {
    const r = vacuum();
    console.log(`Đã dọn xong. Kích thước database: ${r.before} -> ${r.after}. Kiểm tra: ok.`);
  } catch (e) {
    console.error('Không dọn được: ' + (/locked|busy/i.test(e.message) ? 'web hoặc worker còn đang chạy. Dừng chúng rồi chạy lại.' : e.message));
    process.exitCode = 1;
  }
}

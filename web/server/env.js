/** Nạp web/.env cho worker (Next.js tự nạp cho web). Không ghi đè biến đã có. */
const fs = require('fs');
const path = require('path');

function loadEnv(file = path.join(__dirname, '..', '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2];
    // Giá trị có ngoặc thì lấy nguyên trong ngoặc; không ngoặc thì bỏ chú thích " # ..." cuối dòng
    // (giống dotenv của Next.js và env_file của Docker Compose).
    // Không tham lam: KEY="abc" # lấy từ mục "Webhook" phải ra abc, không nuốt tới dấu ngoặc trong chú thích.
    const q = v.match(/^"([^"]*)"\s*(?:#.*)?$/) || v.match(/^'([^']*)'\s*(?:#.*)?$/);
    v = q ? q[1] : v.replace(/\s+#.*$/, '').trim();
    process.env[m[1]] = v;
  }
}

module.exports = { loadEnv };

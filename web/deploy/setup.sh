#!/usr/bin/env bash
# Cài / cập nhật Dịch AI trên VPS Linux. Chạy lại được nhiều lần (mỗi lần git pull xong).
#   cd dich-thuat-ai/web && bash deploy/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."

need() { command -v "$1" >/dev/null 2>&1; }

if ! need pdftoppm || ! need pdfinfo; then
  echo "→ Cài poppler-utils (đọc PDF)"
  if need apt-get; then sudo apt-get update -y && sudo apt-get install -y poppler-utils
  elif need dnf; then sudo dnf install -y poppler-utils
  else echo "Hãy tự cài poppler-utils (pdftoppm, pdfinfo)"; exit 1; fi
fi

node -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a<22||(a===22&&b<5)) {console.error("Cần Node.js >= 22.5 (đang là "+process.version+")"); process.exit(1)}'

if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s|^NEXTAUTH_SECRET=.*|NEXTAUTH_SECRET=$(openssl rand -base64 32)|" .env
  echo "→ Đã tạo .env. Điền GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AI_API_KEY rồi chạy lại script này."
  exit 0
fi

echo "→ Cài thư viện"
npm ci
echo "→ Kiểm tra"
npm test
echo "→ Build"
npm run build

need pm2 || sudo npm install -g pm2
pm2 startOrReload deploy/ecosystem.config.cjs
pm2 save
echo "✓ Xong. Web chạy ở http://127.0.0.1:3000 — trỏ Cloudflare Tunnel dich.airender.vn vào địa chỉ này."
echo "  Lần đầu: chạy 'pm2 startup' và làm theo lệnh nó in ra để tự chạy khi VPS khởi động lại."

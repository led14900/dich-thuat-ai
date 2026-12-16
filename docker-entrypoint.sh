#!/bin/sh
# Chạy app bằng user "node" thay vì root. Lúc khởi động (còn quyền root): giao thư mục dữ liệu
# (volume cũ do root tạo) cho user node, rồi hạ quyền. Không chạy bằng root thì chạy thẳng.
set -e
if [ "$(id -u)" = "0" ]; then
  DIR="${DATA_DIR:-/data}"
  mkdir -p "$DIR"
  # Chỉ đổi chủ khi cần (lần đầu sau khi nâng cấp), không quét lại cả thư mục mỗi lần khởi động.
  if [ "$(stat -c %U "$DIR")" != "node" ] || [ -n "$(find "$DIR" ! -user node -print -quit 2>/dev/null)" ]; then
    chown -R node:node "$DIR"
  fi
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"

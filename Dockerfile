# Dịch AI (web + worker) — build từ thư mục gốc repo vì worker dùng chung ../lib với app desktop.
FROM node:22-bookworm-slim

# poppler-utils: pdfinfo đếm trang, pdftoppm render trang PDF thành ảnh cho AI đọc.
# Thu nhỏ ảnh khách tải lên dùng gói npm sharp (mang sẵn libvips cho Linux), không cần cài thêm gói hệ thống.
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund

COPY lib ./lib
COPY web ./web

ENV NEXT_TELEMETRY_DISABLED=1
RUN cd web && DATA_DIR=/tmp/build-data npm run build && rm -rf /tmp/build-data

# Thư mục cache của Next ghi lúc chạy: giao cho user node (app không chạy bằng root, xem docker-entrypoint.sh).
RUN chown -R node:node /app/web/.next
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

WORKDIR /app/web
ENV NODE_ENV=production DATA_DIR=/data
VOLUME /data
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "node_modules/next/dist/bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]

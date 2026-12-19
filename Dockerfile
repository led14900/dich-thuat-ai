# Dịch AI (web + worker) — build từ thư mục gốc repo vì worker dùng chung ../lib với app desktop.
FROM node:22-bookworm-slim

# poppler-utils: pdfinfo đếm trang, pdftoppm render trang PDF thành ảnh cho AI đọc.
# Thu nhỏ ảnh khách tải lên dùng gói npm sharp (mang sẵn libvips cho Linux), không cần cài thêm gói hệ thống.
# ffmpeg/ffprobe: Thuyết minh video (tách âm thanh, chia phần, trộn giọng AI, ghép mp4).
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/*

# yt-dlp: bản chạy độc lập chính thức (không cần Python). Mặc định lấy bản mới nhất lúc build;
# ghim phiên bản: --build-arg YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/download/<phiên bản>/yt-dlp_linux
# Cập nhật không cần build lại: YTDLP_AUTO_UPDATE=1 (docker-entrypoint.sh chạy yt-dlp -U lúc khởi động). Xem web/DEPLOY.md.
ARG YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux
ADD ${YTDLP_URL} /usr/local/bin/yt-dlp
RUN chmod 755 /usr/local/bin/yt-dlp
# YouTube cần chạy JavaScript để lấy link tải: dùng Node có sẵn trong image (yt-dlp mặc định chỉ tìm Deno).
ENV YTDLP_EXTRA_ARGS="--js-runtimes node"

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
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]

# Dịch AI (web + worker) — build từ thư mục gốc repo vì worker dùng chung ../lib với app desktop.
FROM node:22-bookworm-slim

# poppler-utils: pdfinfo đếm trang, pdftoppm render trang PDF thành ảnh cho AI đọc.
# Thu nhỏ ảnh khách tải lên dùng gói npm sharp (mang sẵn libvips cho Linux), không cần cài thêm gói hệ thống.
# ffmpeg/ffprobe: Thuyết minh video (tách âm thanh, chia phần, trộn giọng AI, ghép mp4).
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/*

# Demucs: tách giọng / nhạc nền cho Thuyết minh video ("Tách nhạc nền"). Chạy bằng CPU (PyTorch bản CPU, không cần GPU).
# Image nặng thêm khoảng 1 GB, build lâu hơn lần đầu. Không muốn cài: --build-arg WITH_DEMUCS=0
# (hoặc WITH_DEMUCS=0 trong .env, docker-compose.yml chuyển vào) — ô chọn tự ẩn khi máy chủ không có demucs.
# Model htdemucs (~80 MB) tải sẵn lúc build để lúc chạy không cần mạng.
ARG WITH_DEMUCS=1
ENV TORCH_HOME=/opt/demucs/models
RUN if [ "$WITH_DEMUCS" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends python3 python3-venv \
   && rm -rf /var/lib/apt/lists/* \
   && python3 -m venv /opt/demucs \
   && /opt/demucs/bin/pip install --no-cache-dir --upgrade pip \
   && /opt/demucs/bin/pip install --no-cache-dir torch==2.5.1 torchaudio==2.5.1 \
        --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple \
   && /opt/demucs/bin/pip install --no-cache-dir demucs==4.0.1 soundfile \
   && /opt/demucs/bin/python -c "from demucs.pretrained import get_model; get_model('htdemucs')" \
   && chmod -R a+rX /opt/demucs \
   && ln -s /opt/demucs/bin/demucs /usr/local/bin/demucs; \
    fi

WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund

COPY lib ./lib
COPY web ./web

ENV NEXT_TELEMETRY_DISABLED=1
RUN cd web && DATA_DIR=/tmp/build-data npm run build && rm -rf /tmp/build-data

# yt-dlp: bản chạy độc lập chính thức (không cần Python). Mặc định lấy bản mới nhất lúc build;
# đặt sau npm ci/build để bản yt-dlp mới không làm build lại app.
# ghim phiên bản: --build-arg YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/download/<phiên bản>/yt-dlp_linux
# Cập nhật không cần build lại: YTDLP_AUTO_UPDATE=1 (docker-entrypoint.sh chạy yt-dlp -U lúc khởi động). Xem web/DEPLOY.md.
ARG TARGETARCH
ARG YTDLP_URL=
RUN URL="$YTDLP_URL"; \
    if [ -z "$URL" ]; then \
      case "${TARGETARCH:-amd64}" in \
        amd64) F=yt-dlp_linux ;; arm64) F=yt-dlp_linux_aarch64 ;; \
        *) echo "yt-dlp: chưa hỗ trợ kiến trúc $TARGETARCH, đặt YTDLP_URL" >&2; exit 1 ;; \
      esac; \
      URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download/$F"; \
    fi; \
    node -e "fetch(process.argv[1]).then(async r=>{if(!r.ok)throw new Error('HTTP '+r.status);require('fs').writeFileSync('/usr/local/bin/yt-dlp',Buffer.from(await r.arrayBuffer()))}).catch(e=>{console.error(e.message);process.exit(1)})" "$URL" \
 && chmod 755 /usr/local/bin/yt-dlp
# YouTube cần chạy JavaScript để lấy link tải: dùng Node có sẵn trong image (yt-dlp mặc định chỉ tìm Deno).
ENV YTDLP_EXTRA_ARGS="--js-runtimes node"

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

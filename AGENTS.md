# AGENTS.md — dich-thuat-ai

Quy ước cho agent lập trình. Chi tiết cấu hình, vận hành, triển khai: `web/DEPLOY.md`.

## Phạm vi
- `web/` — website **Dịch AI**: Next.js 15 App Router, React 19, Tailwind v4, JavaScript thuần (không TypeScript), máy chủ CommonJS.
  - `app/`: `/app` dịch tài liệu, `/app/cabin` Dịch Cabin trực tiếp, `/admin`, `/api/*`.
  - `server/`: SQLite `db.js`, `billing.js` (credit, sổ cái), `ingest.js`, `retention.js`, `payments.js` (SePay); `server/cabin/` relay WebSocket Live.
  - `server.js`: Next + WebSocket `/api/cabin/ws` chung cổng; chạy bằng `node server.js`, không `next start`.
  - `worker/index.js`: dịch tài liệu nền (đọc trang PDF/ảnh bằng model vision → Markdown → dịch → Word).
  - Thuyết minh video (`docs/video/THIET-KE.md`): `server/video.js`, `worker/video.js` (job `kind='video'`, chia phần,
    ffmpeg + yt-dlp), `app/api/video/*`. Tách khỏi Dịch Cabin. Máy chủ chỉ giữ kết quả tới khi trình duyệt ack.
  - `test/`: `node --test`; mock `mock-ai.js` (chat), `mock-live-upstream.js` (Live).
- `lib/` — thư viện dịch dùng chung với app desktop. Web chỉ dùng `providers/{openai-compatible,base-provider,translate-utils}.js`, `extract-prompt.js`, `prompt-templates.js`, `docx-generator.js`, `markdown-parser.js`, `docx-math.js`, `markdown-two-column.js`. Giữ CommonJS, không `require('electron')` ở đường code web chạy tới.
- `Dockerfile`, `docker-compose.yml`, `docker-entrypoint.sh`, `setup-env.ps1` ở gốc là của bản web (build từ gốc vì cần `lib/`).
- **App desktop Electron** (`main.js`, `preload.js`, `renderer/`, `build/`, `scripts/` gốc, `package.json` gốc) là bản cũ (legacy): ngoài phạm vi rà soát và không sửa, trừ khi được yêu cầu rõ.
- `docs/cabin-live/proxyai-live-api.md` là tài liệu tham chiếu; `docs/cabin-live/archive/` và các file kế hoạch/prompt/báo cáo khác trong `docs/` là lịch sử, không làm theo.

## Lệnh (trong `web/`)
```bash
npm ci
npm run dev       # http://localhost:3100
npm run worker    # terminal riêng
npm test          # phải đạt trước khi commit
npm run build     # phải build được
```
Thử không tốn tiền: xem `web/DEPLOY.md` (`DEV_LOGIN`, `mock-ai.js`, `mock-live-upstream.js`, `test/cabin-production.js`). Test không gọi ProxyAI thật.

## Quy ước bắt buộc
- Chữ giao diện: tiếng Việt có dấu, xưng "bạn", câu ngắn, trung tính. Comment code tiếng Việt là bình thường.
- Tiền là số nguyên **micro-USD** (`MICRO` trong `server/db.js`; 1 credit = 1 USD phí AI). Không dùng số thực cho số dư. Mọi thay đổi số dư ghi vào bảng `ledger`, trong `tx()`.
- Không commit `web/.env`, `web/data/`, `.nextauth-secret`, APK, bản sao lưu. Không ghi khoá thật vào file mẫu hay tài liệu.
- `AI_API_KEY` chỉ ở máy chủ: không đưa vào `NEXT_PUBLIC_*`, URL, log hay phản hồi trình duyệt. Lỗi thô của nhà cung cấp chỉ vào log máy chủ; khách nhận câu ngắn.
- Không log nội dung tài liệu, lời nói hay âm thanh của khách.
- Tài liệu và video của khách lưu trong IndexedDB (`web/components/localDocs.js`, `localVideos.js`): đổi cấu trúc thì phải nâng phiên bản và chuyển dữ liệu cũ, không để mất dữ liệu đã lưu (sau ack có thể là bản duy nhất).
- Prompt AI đi kèm MỖI trang/đoạn: thêm chữ là nhân với số trang. Đổi prompt (`lib/extract-prompt.js`, `lib/prompt-templates.js`, `lib/providers/translate-utils.js`, `web/server/cabin/frames.js`, `translator.js`, `web/worker/video.js`) cần người duyệt và thử trên tài liệu mẫu.
- Web/marketing không nói dịch bằng Claude: model trên web là GPT và Gemini qua ProxyAI.
- Một tiến trình web và một worker cho mỗi database. Không `docker compose down -v` (xoá volume dữ liệu).
- Commit message tiếng Việt, ngắn. Agent không tự deploy; chỉ push khi được yêu cầu.

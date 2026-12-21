# AGENTS.md — dich-thuat-ai

Quy ước cho agent lập trình. Cấu hình, vận hành, triển khai: `web/DEPLOY.md` (chỉ đọc mục cần dùng).

## Phạm vi
- `web/` — website **Dịch AI**: Next.js 15 App Router, React 19, Tailwind v4, JavaScript thuần (không TypeScript); máy chủ CommonJS.
  - `app/`: trang công khai, `/app` dịch tài liệu, `/app/cabin` Dịch Cabin, `/app/video` lồng tiếng, `/admin`, `/api/*`.
  - `server/`: `db.js` (SQLite), `billing.js` (credit, sổ cái), `ingest.js`, `retention.js`, `payments.js` (SePay), `video.js`; `server/cabin/` relay WebSocket Live.
  - `server.js`: Next + WebSocket `/api/cabin/ws` chung cổng; chạy bằng `node server.js`, không `next start`.
  - `worker/index.js`: dịch tài liệu nền (trang PDF/ảnh → model vision → Markdown → dịch → Word). `worker/video.js`: job `kind='video'`, thiết kế ở `docs/video/THIET-KE.md`; tách khỏi Dịch Cabin.
  - `test/`: `node --test`; mock `mock-ai.js` (chat, chép lời, đọc giọng), `mock-live-upstream.js` (Live).
- `lib/` — dùng chung với app desktop. Web chạy tới `providers/{openai-compatible,base-provider,translate-utils}.js`, `extract-prompt.js`, `prompt-templates.js`, `docx-*.js`, `markdown-*.js`, `translate-output-mode.js`. Giữ CommonJS, không `require('electron')` ở các file này; sửa thì không làm hỏng app desktop.
- `Dockerfile`, `docker-compose.yml`, `docker-entrypoint.sh`, `setup-env.ps1` ở gốc là của bản web (build từ gốc vì cần `lib/`).
- **Không sửa** app desktop Electron cũ (`main.js`, `preload.js`, `renderer/`, `build/`, `scripts/` gốc, `package.json` gốc) trừ khi được yêu cầu rõ.
- Tài liệu còn hiệu lực: `docs/video/THIET-KE.md`, `docs/cabin-live/proxyai-live-api.md`, `docs/brand/`. `docs/cabin-live/archive/` và `review/` là lịch sử, không làm theo.

## Lệnh (trong `web/`)
```bash
npm ci
npm run dev       # http://localhost:3100
npm run worker    # terminal riêng
npm test          # phải đạt trước khi commit
npm run build     # phải build được
```
Thử không tốn tiền (`DEV_LOGIN`, mock, `test/cabin-production.js`): xem `web/DEPLOY.md`. Test không gọi ProxyAI thật.

## Quy ước bắt buộc
- **Tiền** là số nguyên micro-USD (`MICRO` trong `server/db.js`; 1 credit = 1 USD phí AI), không dùng số thực cho số dư. Mọi thay đổi số dư ghi vào bảng `ledger`, trong `tx()`.
- **Bí mật:** không commit `web/.env`, `web/data/`, `.nextauth-secret`, APK, bản sao lưu; không ghi khoá thật vào file mẫu hay tài liệu. `AI_API_KEY` chỉ ở máy chủ: không đưa vào `NEXT_PUBLIC_*`, URL, log hay phản hồi trình duyệt. Lỗi thô của nhà cung cấp chỉ vào log máy chủ; khách nhận câu ngắn.
- **Riêng tư:** không log nội dung tài liệu, lời nói hay âm thanh của khách.
- **IndexedDB** (`web/components/localDocs.js`, `localVideos.js`, `cabin/cabinStore.js`) có thể là bản duy nhất của khách sau ack: đổi cấu trúc thì nâng phiên bản và chuyển dữ liệu cũ.
- **Prompt AI** đi kèm MỖI trang/đoạn, thêm chữ là nhân với số trang. Đổi prompt (`lib/extract-prompt.js`, `lib/prompt-templates.js`, `lib/providers/translate-utils.js`, `web/server/cabin/frames.js`, `translator.js`, `web/worker/video.js`) cần người duyệt và thử trên tài liệu mẫu.
- **Giao diện:** chữ tiếng Việt có dấu, xưng "bạn", câu ngắn, trung tính. Màu, logo, hình theo `docs/brand/HUONG-DAN-NHAN-DIEN.md`; không dùng hoạ tiết chìm ở nền.
- **Marketing:** không nói dịch bằng Claude (model là GPT và Gemini qua ProxyAI); không ghi địa chỉ web lên ảnh, video, bài đăng vì còn có thể đổi; không bịa đánh giá.
- **Vận hành:** một tiến trình web và một worker cho mỗi database. Không `docker compose down -v` (xoá volume dữ liệu).
- **Git:** commit message tiếng Việt, ngắn. Agent không tự deploy; chỉ push khi được yêu cầu.

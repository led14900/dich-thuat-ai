# Prompt cho agent B (Antigravity CLI · Gemini 4 Neon, mức xhigh)

> **Tài liệu lịch sử, đã cũ** (giao việc/bàn giao một lần, giai đoạn 1, 18/12/2026; việc đã xong và đã gộp). Không làm theo tài liệu này. Thiết kế hiện tại: xem code `web/server/cabin/`, `web/components/cabin/` và `web/DEPLOY.md`; quy ước chung ở `AGENTS.md`.

Dán nguyên văn phần dưới vào agy CLI, chạy trong thư mục repo `dich-thuat-ai` (có thể là một bản clone riêng, chạy song song với agent A).

---

Bạn là agent B, phụ trách phần GIAO DIỆN của tính năng "Dịch Cabin trực tiếp" trong web Dịch AI (thư mục `web/`, Next.js 15 App Router, React 19, Tailwind v4, JavaScript thuần).

1. `git fetch origin claude/vigilant-sagan-0nxcu6 && git checkout -B cabin-frontend origin/claude/vigilant-sagan-0nxcu6`
2. Đọc kỹ, theo thứ tự:
   - `docs/cabin-live/KE-HOACH.md`: kế hoạch. Phần của bạn là mục 4 và 7B.
   - `web/server/cabin/protocol.js`: hợp đồng với máy chủ. KHÔNG sửa file này.
   - `docs/cabin-live/proxyai-live-api.md`: phần ví dụ trình duyệt, để hiểu âm thanh vào/ra.
   - Code giao diện hiện có, để theo đúng phong cách: `web/app/app/page.js`, `web/app/app/TranslateForm.js`, `web/app/app/storage/`, `web/components/localDocs.js`, `web/components/Pager.js`, `web/app/admin/*`, `web/app/globals.css`.
3. Viết `web/scripts/mock-cabin-ws.js` trước, để làm giao diện mà không cần máy chủ thật. Agent A đang làm máy chủ song song.
4. Làm toàn bộ mục 7B.
   - Chỉ sửa các file trong danh sách "Được sửa / tạo" của B.
   - Không sửa `web/package.json`.
   - Chữ hiển thị là tiếng Việt có dấu, xưng "bạn".
5. Chạy `cd web && npm run build`. Kiểm tra cả luồng bằng Playwright, với mock, ở viewport máy tính và điện thoại. Không được có lỗi console.
6. Commit theo từng bước nhỏ, message tiếng Việt, rồi `git push -u origin cabin-frontend`.
7. Cuối cùng thêm vào mục 10 của `KE-HOACH.md`:
   - những gì đã làm;
   - những gì chưa làm hoặc còn nghi ngờ;
   - mọi chỗ lệch so với kế hoạch, kèm lý do;
   - API nào của A bạn đã gọi theo giả định.

Ràng buộc chung:
- Không thêm animation lặp.
- Không đổi IndexedDB của `localDocs.js`.
- Không bao giờ đặt khoá AI hay URL ProxyAI trong code client.

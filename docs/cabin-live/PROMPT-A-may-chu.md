# Prompt cho agent A (Codex · GPT-6.3 Astra, mức ultra)

> **Tài liệu lịch sử, đã cũ** (giao việc/bàn giao một lần, giai đoạn 1, 18/12/2026; việc đã xong và đã gộp). Không làm theo tài liệu này. Thiết kế hiện tại: xem code `web/server/cabin/`, `web/components/cabin/` và `web/DEPLOY.md`; quy ước chung ở `AGENTS.md`.

Dán nguyên văn phần dưới vào Codex CLI, chạy trong thư mục repo `dich-thuat-ai`.

---

Bạn là agent A, phụ trách phần MÁY CHỦ của tính năng "Dịch Cabin trực tiếp" trong web Dịch AI (thư mục `web/`, Next.js 15, CommonJS ở `web/server`).

1. `git fetch origin claude/vigilant-sagan-0nxcu6 && git checkout -B cabin-backend origin/claude/vigilant-sagan-0nxcu6`
2. Đọc kỹ, theo thứ tự:
   - `docs/cabin-live/KE-HOACH.md`: kế hoạch. Phần của bạn là mục 6 và 7A.
   - `docs/cabin-live/proxyai-live-api.md`: tài liệu ProxyAI Live.
   - `web/server/cabin/protocol.js`: hợp đồng với giao diện. KHÔNG sửa file này.
   - Code hiện có: `web/server/db.js`, `billing.js`, `session.js`, `auth.js`, `paging.js`, `env.js`, `web/worker/index.js`, `web/test/core.test.js`.
3. Làm Giai đoạn 0 (probe) nếu `web/.env` có `AI_API_KEY`. Không in, không commit khoá. Ghi kết quả vào mục 10 của `KE-HOACH.md`, commit, push nhánh.
4. Làm toàn bộ mục 7A.
   - Chỉ sửa các file trong danh sách "Được sửa / tạo" của A.
   - Không sửa `web/package.json` ngoài `scripts.start` và `scripts.dev`; `ws` đã được cài sẵn.
   - Viết test đầy đủ các ca đã liệt kê.
5. Chạy `cd web && npm test && npm run build`. Mọi test phải đạt, kể cả 63 test cũ.
6. Commit theo từng bước nhỏ, message tiếng Việt, rồi `git push -u origin cabin-backend`.
7. Cuối cùng thêm vào mục 10 của `KE-HOACH.md`:
   - những gì đã làm;
   - những gì chưa làm hoặc còn nghi ngờ;
   - mọi chỗ lệch so với kế hoạch, kèm lý do.

Ràng buộc chung:
- Không dùng `docker compose down -v`.
- Không đổi hành vi phần dịch tài liệu.
- Không log lời nói hay audio.
- Không để `AI_API_KEY` lọt ra client.

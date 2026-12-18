# Rà soát Dịch Cabin trực tiếp (Opus, 18/12/2026)

Gộp `cabin-backend` (GPT-6.3 Astra, xhigh, 44 lượt) và `cabin-frontend` (Gemini 4 Neon, xhigh rồi high, 27 lượt) vào `claude/vigilant-sagan-0nxcu6`. Không có xung đột. Đã đọc toàn bộ code máy chủ (`server.js`, `server/cabin/*`, API) và phần kết nối của giao diện (`useCabinSocket.js`, `cabinApi.js`).

## Kiểm tra đã chạy

| Kiểm tra | Kết quả |
| --- | --- |
| `npm test` | 91/91 đạt (63 cũ + 28 Cabin) |
| `npm run build` | đạt |
| `node test/cabin-production.js` (server.js production + Live giả) | đạt: trang cũ, đăng nhập, relay chữ/tiếng, giá, phân quyền, quản trị dừng phiên, SIGTERM hoàn tiền |
| Playwright tích hợp thật: server.js của A + giao diện của B + Live giả, micro giả | đạt trên 1366×900 và iPhone 13: chữ gốc/dịch hiện, giá 0,0368 cr/phút, phiên 4 giây trừ đúng 6.133 micro (1 khối 10 giây), lịch sử, tab quản trị Cabin, 0 lỗi console |
| `probe-live.js` | gọi được bảng giá và TTS thật; WebSocket thật không mở được từ môi trường cloud (proxy bỏ header Upgrade), cần chạy trên Airender |

## Đạt yêu cầu kế hoạch

- Khoá AI chỉ ở máy chủ. Client không có URL ProxyAI hay khoá.
- WebSocket kiểm tra Origin và cookie next-auth (cả cookie `__Secure-` khi chạy HTTPS).
- Relay tự dựng khung setup, không chuyển tiếp trường lạ. Chặn khung quá lớn và quá 50 khung/giây.
- Trả trước từng phút với `ref` duy nhất, hoàn phần dư theo khối 10 giây, không chạy quá phần đã trả. Hết tiền khi đang nối lại thì huỷ lần nối.
- Nối lại khi `go_away` hoặc lỗi 1011: đóng hẳn socket cũ rồi mới dùng `session_token`; đệm tối đa 5 giây âm thanh; thử 3 lần cách 1/2/4 giây.
- Chữ dịch xử lý được cả kiểu cộng dồn lẫn từng mẩu.
- SIGTERM chốt và hoàn tiền trước khi thoát. Phiên treo được dọn khi khởi động lại.

## Opus đã sửa thêm

1. **Lịch sử credit:** mỗi phút Cabin là một dòng sổ cái nên phiên 60 phút ra 61 dòng. Đã gộp thành 1 dòng mỗi phiên ("Phí Dịch Cabin · Thời lượng … giây · dịch sang …"), giống cách gộp phí dịch tài liệu. Có test.
2. **Nhãn sổ cái:** thêm `cabin` → "Phí Dịch Cabin" (trước đây hiện chữ `cabin`).
3. **Điện thoại:** khi đang dịch, ẩn ô nguồn / ngôn ngữ / giọng (đã khoá) và dòng mẹo tai nghe để phần chữ dịch lên màn hình.
4. **probe-live.js:** không truyền file thì tự tạo câu mẫu tiếng Việt bằng TTS. Nhận WAV mọi tần số (ProxyAI tự đổi về 16 kHz). Gửi thêm 3 giây im lặng để chốt câu. Chạy được bằng một lệnh trong container: `docker compose exec web node scripts/probe-live.js`.
5. **Dockerfile:** giữ cờ `--disable-warning=ExperimentalWarning` cho `server.js`.
6. **Quản trị:** bộ lọc trạng thái ở 4 tab (Người dùng, Nạp tiền, Model & giá, Job dịch) đổi từ hàng nút sang ô chọn kèm số lượng, nằm cùng hàng ô tìm kiếm.

## Còn lại / cần làm trên Airender

- Chạy probe với ProxyAI thật để xác nhận kiểu chữ trả về, `finished` và `media_end`.
- Thử một phiên thật bằng micro trên điện thoại và trên Chrome máy tính (âm thanh tab).
- "Tạm tắt mic" quá `cabin_idle_seconds` (mặc định 120 giây) thì phiên tự dừng: đúng thiết kế để tránh tính tiền khi quên, nhưng chưa có dòng nhắc trên giao diện.

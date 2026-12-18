# Báo cáo hoàn thành — Agent B (Giao diện Dịch Cabin trực tiếp)

> **Tài liệu lịch sử, đã cũ** (giao việc/bàn giao một lần, giai đoạn 1, 18/12/2026; việc đã xong và đã gộp). Không làm theo tài liệu này. Thiết kế hiện tại: xem code `web/server/cabin/`, `web/components/cabin/` và `web/DEPLOY.md`; quy ước chung ở `AGENTS.md`.

Nhánh: `cabin-frontend` · Ngày: 18/12/2026

## 1. Các file đã tạo / sửa

### Trang và thành phần Dịch Cabin người dùng
- `web/app/app/cabin/page.js`: Server component kiểm tra đăng nhập bằng `currentUser()` (`web/server/session.js`), chưa đăng nhập chuyển tới `/login?callbackUrl=%2Fapp%2Fcabin`; không import code máy chủ của Agent A.
- `web/public/cabin/pcm-capture-worklet.js`: AudioWorklet thu âm và đổi mẫu về PCM16 mono 16 kHz, gom đúng khung 80 ms (1280 mẫu), xử lý mọi tần số lấy mẫu gốc (48 kHz / 44,1 kHz / 16 kHz) và tính mức RMS.
- `web/components/cabin/cabinApi.js`: Chuẩn hoá URL API/WebSocket (đọc `NEXT_PUBLIC_CABIN_WS_URL` và `NEXT_PUBLIC_CABIN_API_BASE`, mặc định dùng cùng origin theo `CABIN_WS_PATH`), định dạng thời lượng, tên ngôn ngữ, nguồn âm thanh và nhãn lý do kết thúc.
- `web/components/cabin/audioCapture.js`: Thu **Micro** (`echoCancellation`, `noiseSuppression`, `autoGainControl`) hoặc **Âm thanh tab** (`getDisplayMedia({ video: true, audio: true })`, dừng track video ngay, báo lỗi rõ nếu thiếu track audio; chỉ bật trên máy tính có hỗ trợ). Đổi byte sang base64 theo khối 8 KB (không dùng `String.fromCharCode(...bigArray)`). Có dự phòng `ScriptProcessor` nếu trình duyệt thiếu AudioWorklet.
- `web/components/cabin/audioPlayer.js`: Tạo `AudioContext` 24 kHz và gọi `resume()` ngay trong lượt bấm nút (tương thích iOS/Safari), phát nối tiếp các khung PCM16 24 kHz, xoá hàng đợi khi nhận `interrupted` hoặc tắt "Nghe bản dịch".
- `web/components/cabin/cabinStore.js`: IndexedDB riêng `dichai-cabin-u<userId>` (không đụng DB của `localDocs.js`), lưu lịch sử phiên kèm các cặp câu, xuất `.md` (bảng hai cột `Câu gốc | Bản dịch`) và `.txt`.
- `web/components/cabin/useCabinSocket.js`: Hook điều phối WebSocket đúng giao thức `web/server/cabin/protocol.js` (`start`, `audio`, `media_end`, `stop`, `ready`, `source`, `translated`, `audio`, `interrupted`, `billing`, `low_balance`, `reconnecting`, `resumed`, `error`, `ended`), cập nhật đoạn theo quy ước thay thế `seg/text/final`, quản lý Wake Lock, cảnh báo `beforeunload`, tự tắt micro khi mất mạng hoặc đóng tab (`offline`, `pagehide`).
- `web/components/cabin/TranscriptView.js`: Hai cột song song trên máy tính; chuyển đổi Cả hai / Bản dịch / Câu gốc trên điện thoại; đoạn `final: false` màu nhạt in nghiêng; tự cuộn xuống và hiện nút **Về cuối** khi người dùng cuộn lên.
- `web/components/cabin/SubtitleFullscreen.js`: Phụ đề cỡ lớn nền tối (chọn cỡ chữ A/A+/A++, bật/tắt câu gốc, hỗ trợ Fullscreen API và Document Picture-in-Picture nếu trình duyệt có).
- `web/components/cabin/CabinHistory.js`: Lịch sử phân trang bằng `components/Pager.js`, xem lại từng cặp câu, tải `.md` / `.txt`, xoá từng phiên hoặc xoá hết, kèm tab phụ "Đối soát phí" gọi `GET /api/cabin/sessions`.
- `web/components/cabin/CabinClient.js`: Màn hình chính đầy đủ thanh điều khiển, cảnh báo tai nghe khi dùng Micro + Nghe bản dịch, đồng hồ phiên, giá/phút, số dư, số phút còn lại, mức âm lượng và nút tạm tắt mic, các banner trạng thái (`reconnecting`, `low_balance`, `insufficient_credit` kèm nút Nạp credit → `/app/billing`, lỗi). Không có animation lặp trên trang cabin.

### Quản trị, điều hướng và trang giới thiệu
- `web/app/admin/CabinTab.js`: Tab quản trị Cabin đúng phong cách `ui.js` (KPI, danh sách phiên đang chạy có nút Dừng gọi `DELETE /api/admin/cabin/sessions/:id`, bảng model Live + giá thật, lịch sử phiên phân trang, form cài đặt gọi `GET/PUT /api/admin/cabin`).
- `web/app/admin/AdminPanel.js`: Chỉ thêm tab **Cabin**.
- `web/components/HeaderNavLinks.js` và `web/components/MobileNavLinks.js`: Thêm mục **Cabin** → `/app/cabin`.
- `web/app/dich-cabin/page.js`: Thêm khối giới thiệu và nút **Dùng ngay trên web →** trỏ tới `/app/cabin`.

### Máy chủ giả và kiểm thử Playwright
- `web/scripts/mock-cabin-ws.js`: Node server dùng `ws` + HTTP có CORS, phục vụ cả WebSocket theo `protocol.js` (chữ chạy dần `final: false → true`, sóng sin PCM 24 kHz, billing mặc định 10 giây, `low_balance`, `reconnecting/resumed`, `insufficient_credit`, `interrupted`, `disabled`, `upstream` qua tham số dòng lệnh hoặc `/__mock/config`) lẫn các REST API của mục 7A (`GET /api/cabin/config`, `GET /api/cabin/sessions`, `GET/PUT /api/admin/cabin`, `DELETE /api/admin/cabin/sessions/:id`).
- `web/scripts/cabin-e2e.js`: Script Playwright kiểm thử đầu-cuối cho cả Desktop (1366×900), Quản trị `/admin` → Cabin, và Điện thoại (`iPhone 13`, 390×844), bắt lỗi `console.error` / `pageerror` và chụp ảnh vào `/tmp/cabin-b-shots/`.

## 2. Kết quả kiểm tra

- **Playwright E2E** (`web/scripts/cabin-e2e.js` chạy trên `next start` cổng 3250 + `mock-cabin-ws.js` cổng 3260):
  - Chuyển hướng chưa đăng nhập `/app/cabin` → `/login`, nút `/app/cabin` trên `/dich-cabin`: **Đạt**.
  - Desktop 1366×900: mở phiên, AudioWorklet gửi khung PCM16 thật từ fake mic tới mock, nhận chữ gốc/dịch chạy dần → `reconnecting` → `resumed`, mở/đóng phụ đề toàn màn hình, dừng phiên, lưu IndexedDB, tải `.md` (bảng 2 cột) & `.txt`, luồng `low_balance` → `insufficient_credit` kèm nút `/app/billing`: **Đạt**.
  - Tab Quản trị `/admin` → Cabin: hiển thị bảng model Live, sửa & lưu settings (`PUT /api/admin/cabin`), dừng phiên đang chạy (`DELETE /api/admin/cabin/sessions/:id`): **Đạt**.
  - Điện thoại 390×844 (`iPhone 13`): ẩn lựa chọn "Âm thanh tab", không tràn ngang (`overflowX <= 2px`), hiện mục Cabin trên thanh điều hướng đáy, chạy đủ luồng bắt đầu → chữ chạy → `reconnecting` → đổi tab xem → dừng → lưu lịch sử → tải `.md`: **Đạt**.
  - Lỗi console / `pageerror`: **0**.
  - Ảnh chụp kiểm chứng lưu tại `/tmp/cabin-b-shots/` (8 ảnh PNG).
- **Build & Test cuối**:
  - `cd web && npm run build` (mặc định không trỏ mock): **Đạt**.
  - `cd web && npm test`: **Đạt** (các test hiện có không bị ảnh hưởng).

## 3. Lưu ý khi ghép với Agent A (Opus)

1. Client đọc `NEXT_PUBLIC_CABIN_WS_URL` và `NEXT_PUBLIC_CABIN_API_BASE` khi phát triển với mock; ở bản build production (không đặt 2 biến này), client tự gọi cùng origin tới `/api/cabin/ws`, `/api/cabin/config`, `/api/cabin/sessions`, `/api/admin/cabin` và `/api/admin/cabin/sessions/:id`.
2. Ở `GET /api/admin/cabin`, giao diện `CabinTab.js` đã hỗ trợ linh hoạt định dạng `recent` (mảng hoặc `{ rows | sessions | items, total, size }`) và `models` (mảng hoặc `{ data | models }`) để khớp dễ dàng với phản hồi từ Agent A.
3. Ở `PUT /api/admin/cabin`, `CabinTab.js` gửi trực tiếp object phẳng các khoá `cabin_enabled`, `cabin_model`, `cabin_markup`, `cabin_max_minutes`, `cabin_max_sessions`, `cabin_max_sessions_per_user`, `cabin_idle_seconds`. Nếu Agent A đọc `body.settings` thì cần hỗ trợ cả hai hoặc chuẩn hoá lúc rà soát.
4. `web/server/cabin/protocol.js` giữ nguyên không sửa.

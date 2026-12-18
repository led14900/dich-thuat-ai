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

## Cập nhật 18/12: chuyển sang phiên dịch theo câu

- Bỏ model dịch đồng thời `gemini-4-live-translate` (ra từng cụm 2–3 giây; ứng dụng Android cũng đã bỏ). Mặc định mới: `google/gemini-live-1` (0,0225 USD/phút), database cũ đang chọn model `*-live-translate` được tự đổi khi khởi động.
- Setup giống ứng dụng Android: `system_instruction` phiên dịch nối tiếp (chỉ dịch, không trả lời; im lặng nếu đã đúng ngôn ngữ đích, hoặc đọc lại khi bật "echo"), `automatic_activity_detection.silence_duration_ms=600`, `language_code` BCP-47 của ngôn ngữ đích (bỏ với Trung phồn thể, Lào, Khmer, Ả Rập), `thinking_level` thấp nhất model nhận (`minimal` cho live-1, `low` cho duplex, không gửi cho 3.8-live).
- Quản trị chỉ cho chọn model Live loại hội thoại. Nhãn trạng thái đọc trường `stage` của ProxyAI.
- Nối lại: ProxyAI báo phiên cũ vẫn đang mở (`session_in_use` / "already connected") thì mở phiên mới không dùng `session_token`.
- Giao diện: sửa lỗi hàng điều khiển bị bóp (class `lg:col-span-*` dính liền biến nên Tailwind không sinh); bố cục 12 cột chuyển sang từ 1280 px, dưới đó 2 cột.
- `scripts/probe-live.js` gửi đúng khung setup relay dùng (đổi model bằng `CABIN_PROBE_MODEL`).
- Âm thanh tab dịch đồng thời cũng bằng `gemini-live-1` (không dùng `*-live-translate`): chỉ dẫn "simultaneous interpreter", `activity_handling: NO_INTERRUPTION` để tiếng mới không cắt bản dịch đang đọc, VAD chốt cụm sau 300 ms với `end_of_speech_sensitivity: 1`. Micro giữ dịch theo câu (600 ms).
- Hiển thị theo cặp: lời gốc dồn vào cặp đang chờ tới khi model bắt đầu đọc bản dịch thì chốt, bản dịch nhận cùng số; lời dịch nhiều mẩu ngắn được gộp thành câu (chốt ở dấu kết câu, câu > 280 ký tự hoặc hết lượt). Máy tính hiện mỗi hàng một cặp (gốc trái, dịch phải).
- Thêm nút "Dừng phiên" ngay trên khung nội dung; nhãn tạm ngừng ghi đúng nguồn (mic / tab). Dừng: client tắt thu âm, gửi stop, máy chủ chốt nốt đoạn đang chờ, tính tiền và hoàn phần dư (kiểm thử: dừng sau ~0,1 giây, phiên ghi `user`).
- Lời dặn dịch đồng thời: nói gọn để không bị tụt lại sau người nói.

## Cập nhật: âm thanh tab chạy kiểu phụ đề trước (thiết kế và mã do Fable 5.2, Opus rà và chạy thử)

- Tab: `gemini-transcribe-live-1` chép lời liên tục; relay tự chốt đoạn (dấu kết câu, dấu phẩy sau 90 ký tự, 150 ký tự hoặc chờ 6 giây), dịch từng đoạn bằng model chữ (`gemini-3.5-flash-lite`, tối đa 3 lệnh song song, có bản nháp cho đoạn đang nói). Bật "Nghe bản dịch" thì trình duyệt đọc bản dịch bằng giọng có sẵn và tắt tiếng gốc của tab (`suppressLocalAudioPlayback`), không thu lại tiếng của trang (`restrictOwnAudio`).
- Giá tab = (giá chép lời + 16.000 token vào, 3.000 token ra mỗi phút theo giá model chữ) × hệ số ≈ 0,0188 USD/phút; relay đếm token thật và ngừng dịch khi vượt hạn mức đã thu.
- Quản trị có chọn "Âm thanh tab": phụ đề (mặc định) hoặc giọng đọc bằng model phiên dịch (cách cũ) để quay lại không cần cập nhật.
- Opus đo thật qua ProxyAI (từ máy chủ đám mây): `gemini-3.5-flash-lite` dịch một câu mất khoảng 2–2,6 giây, nhanh nhất trong các model chữ đã thử (3.1-flash-lite 2,1–2,9 s, 3.8-flash 5,5 s do token suy nghĩ, gpt-6-luna 3,8–12 s). Chạy thử trong Chromium với ProxyAI giả: chia sẻ tab, phụ đề gốc/dịch theo cặp, dừng phiên, tính tiền đúng nguồn tab.
- Cần kiểm tra trên máy thật: `docker compose exec web node scripts/probe-live.js --tab` (xem dạng khung chép lời tạm, độ trễ, token mỗi phút).

# Báo cáo A — Máy chủ Dịch Cabin trực tiếp

> **Tài liệu lịch sử, đã cũ** (giao việc/bàn giao một lần, giai đoạn 1, 18/12/2026; việc đã xong và đã gộp). Không làm theo tài liệu này. Thiết kế hiện tại: xem code `web/server/cabin/`, `web/components/cabin/` và `web/DEPLOY.md`; quy ước chung ở `AGENTS.md`.

**Nhánh:** `cabin-backend` · **Ngày:** 18/12/2026 · **Phạm vi:** mục 6 và 7A, theo điều chỉnh của Opus.

Máy chủ đã qua kiểm thử với ProxyAI giả, kể cả khi chạy bản production sau build. **Chưa thử WebSocket ProxyAI thật** vì proxy của môi trường này bỏ header Upgrade. Không đổi `KE-HOACH.md`, `protocol.js`, mã giao diện, dependency hay lockfile. Không push.

## Kết quả kiểm tra

Chạy trong `web/` với Node.js 22.23.5, Next.js 15.5.31, dữ liệu thử ở `/tmp/cabin-a-data`, chỉ dùng các cổng trong dải 3210–3249.

| Kiểm tra | Kết quả |
| --- | --- |
| `npm test` | **91/91 đạt**: 63 cũ + 28 Cabin; 0 bỏ qua. Một lượt trước đó bài đo thời gian OCR cũ trượt; chạy riêng và các lượt toàn bộ cuối đều đạt, không sửa bài cũ hay ngưỡng. |
| `npm run build` | **Đạt**, 9/9 trang tĩnh, đủ 4 đường dẫn API Cabin. Lượt cuối build với `DEV_LOGIN=0`. Có cảnh báo Next suy luận workspace từ nhiều lockfile và Node về `node:sqlite` thử nghiệm. |
| `node test/cabin-production.js` | **Đạt**. Script tự chạy `node server.js` cổng 3232 và mock 3231. Kiểm tra `/`, `/app`, đăng nhập thử NextAuth, `/api/me`, API Cabin, client `ws` gửi PCM và nhận hai luồng chữ cùng audio mẫu; kiểm tra phân quyền, đổi giá, quản trị dừng phiên, lịch sử, cache dùng chung, `SIGTERM` hoàn tiền và thoát 0. |
| Dev | Sau khi tải `/` (200), HMR nhận `sync` và WebSocket Cabin cùng hoạt động. API chưa đăng nhập trả 401. |
| Khoá và probe | Build với giá trị `AI_API_KEY` giả có dấu nhận biết, không thấy giá trị này trong `.next/static`. Tên biến xuất hiện trong thông báo thiếu cấu hình có sẵn của `AdminPanel.js`. Chạy probe với PCM và mock: nhận khung, che token, rút gọn `data`, gửi `media_end`, đóng 1000. |

## Phần đã làm

- `web/server.js` nạp `web/.env`, phục vụ HTTP Next và `/api/cabin/ws` trên cùng cổng. Với Next 15.5.31 dùng handler router sau `prepare()` để wrapper không tự gắn thêm listener `upgrade` khi có HTTP đầu tiên. Dev chuyển upgrade khác cho HMR; production huỷ. `npm start` và `npm run dev` dùng custom server; Dockerfile chỉ đổi `CMD`.
- Relay kiểm tra Origin, JWT cookie NextAuth (cả `__Secure-` và cookie chia phần), tài khoản, `start` trong 10 giây, giới hạn phiên kể cả khi chờ setup, loại khung, base64 PCM16, kích thước và 50 khung/giây. Tự dựng setup, không nhận model, token, chỉ dẫn hay công cụ từ client. Ping hai phía mỗi 25 giây. Một upstream gửi JSON hỏng không làm mất phiên khác.
- Chữ gốc và dịch đánh số `seg` độc lập. Nếu chữ mới bắt đầu bằng toàn bộ chữ cũ của đoạn thì thay thế; nếu không thì nối thêm. Có test cả cộng dồn và từng mẩu. Chốt khi `finished`, khi hết lượt, bị ngắt hoặc kết thúc phiên. Relay không ghi lời nói, âm thanh hay token nối lại vào log hoặc DB.
- Khi `go_away` hoặc đóng 1011, đợi socket cũ đóng hẳn rồi nối với token khả dụng cuối cùng. Thử tối đa 3 lần sau 1/2/4 giây, giữ tối đa 5 giây PCM mới nhất. Đồng hồ tính tiền vẫn chạy; hết phút đã trả mà không đủ số dư thì dừng cả việc nối lại.
- Thêm 7 settings và migration `cabin_sessions`. Giá `round(usd_per_minute × cabin_markup × 1e6)` chốt cho từng phiên. Cache bảng model 10 phút trong RAM, dùng lại khi GET lỗi, không mở phiên nếu chưa có giá. Mỗi phút trả trước từ `setup_complete`, `tx()` và `_applyLedger` dùng ref duy nhất. Khi dừng, tính theo khối 10 giây và hoàn dư. Ví dụ giá 36.800 micro/phút, 61 giây tính 70 giây: trừ 73.600, hoàn 30.667, ròng **42.933 micro**.
- `SIGTERM` ngừng nhận phiên, chốt `disconnect`, hoàn tiền và đợi đóng kết nối, giới hạn thoát 10 giây. Lúc khởi động chỉ tiến trình web dọn phiên treo, không hoàn phút đã trả. Không dọn từ migration vì worker cũng mở DB.

## Hợp đồng tích hợp và vận hành

- `GET /api/cabin/config` → `{enabled, languages, voices, credit_micro_per_min, balance_micro, max_minutes}`. `languages` là các cặp mã/tên trong hợp đồng, lọc theo model nếu có danh sách; `voices` là chuỗi tên giọng trong một mảng. Khi bật nhưng chưa có giá, trả HTTP 503 với `code: "upstream"`.
- `GET /api/cabin/sessions?page=1&size=20` → `{rows,total,page,size}` chỉ các phiên đã kết thúc của chính người dùng. `GET /api/admin/cabin` → `{settings,models,active,recent}`; `recent` phân trang cùng dạng và cùng tham số, hàng quản trị có thêm `email`, `name`. Settings trả về dưới dạng chuỗi như DB.
- `PUT /api/admin/cabin` nhận các khoá `cabin_*` trực tiếp hoặc trong `{settings}`; `DELETE /api/admin/cabin/sessions/[id]` dừng với `admin_ended`, trả 404 nếu phiên không còn chạy. Tắt tính năng chặn phiên mới; dùng DELETE để dừng phiên hiện có.
- Chỉ chạy **một tiến trình web** trên mỗi DB: API Next và relay chia sẻ Map trong cùng tiến trình. Giữ cổng 3000 trong container, 3100 ngoài máy. Không đặt `CABIN_UPSTREAM_URL` hay `DEV_LOGIN` trên máy thật. Hướng dẫn trong `web/DEPLOY.md`.
- Lưu ý khi rà soát: tổng `spent_micro` ở API quản trị người dùng cũ tính từ `jobs`, chưa cộng Cabin. Sổ credit ghi riêng từng khoản `cabin` và `refund`; số ròng theo phiên ở `cabin_sessions.charged_micro`. Không sửa API ngoài phạm vi.

## Còn cần xác minh trên Airender

Từ `web/`, chạy `node scripts/probe-live.js <đường-dẫn-file.pcm>` với PCM16 LE mono 16 kHz hoặc WAV cùng định dạng, dùng mẫu tiếng Việt không nhạy cảm. Script đọc `AI_BASE_URL`/`AI_API_KEY` qua `server/env.js`, lấy bảng model, gửi tối đa 10 giây, dịch đích `en`, gửi `media_end` rồi chờ 5 giây. Phiên thật có tính phí; đầu ra chứa lời nói, không đưa vào repo.

Giá 0,0368 USD/phút và thông tin `options.voices`/`options.languages` là kết quả GET do Opus cung cấp, không phải giá gán cứng cho relay. Cần đối chiếu khung thật để xác nhận lúc `finished` xuất hiện, cách trả chữ và phản hồi `media_end`. Sau khi gộp giao diện, kiểm tra micro/tab, nghe tiếng và nối lại qua Tunnel trên máy thật.

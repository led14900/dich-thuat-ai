# Dịch AI — dich.airender.vn

Web dịch tài liệu trả theo credit (1 credit = 1 USD), đăng nhập bằng Gmail, gọi AI qua proxy OpenAI-compatible.
Tái sử dụng phần dịch của app desktop trong `../lib` (đọc trang PDF bằng model vision → Markdown → dịch → xuất Word).

```
web/
  app/            Next.js: trang chủ, /app (dịch), /app/jobs/[id], /app/billing, /admin, /api/*
  server/         db (SQLite), billing (credit, sổ cái, giá), ingest (nhận file), markdown-export
  worker/         tiến trình nền xử lý hàng đợi dịch

```

## Cách tính tiền

`credit trừ = token vào × giá vào + token ra × giá ra` (giá USD / 1M token admin nhập, hệ số lãi = 1).

- Trừ sau **mỗi trang/đoạn** theo `usage` proxy trả về. Proxy không trả usage thì ước lượng theo số ký tự để không bao giờ dịch miễn phí ngoài ý muốn.
- Máy chủ không giữ tài liệu (`server/retention.js`): file gốc xoá ngay khi dịch xong; bản dịch được trình duyệt tải về lưu vào IndexedDB (riêng từng tài khoản) rồi máy chủ xoá. Không ai mở lại thì xoá sau **Quản trị → Cài đặt → Giữ bản dịch chờ tải về** (mặc định 24 giờ). Job dừng giữa chừng giữ file gốc tới hạn đó để "Dịch tiếp". Database chỉ còn thông tin tính tiền (tên file, số trang, token, credit).
- Giá được chốt vào job lúc tạo; admin đổi giá không ảnh hưởng job đang chạy.
- Hết credit giữa chừng: job dừng, phần đã dịch vẫn tải được; nạp thêm rồi bấm **Dịch tiếp** (không tính lại phần đã xong).
- Trang lỗi không tính tiền. Mọi thay đổi số dư nằm trong bảng `ledger`.
- Model giá 0 không bật được (tránh lỡ cho dịch miễn phí bằng tiền của bạn).

## Cài trên máy Airender

Máy đã có sẵn Git, Docker Desktop (Linux engine) và Cloudflare Tunnel chạy dạng service, nên không cần cài thêm gì.
Web chạy ở cổng **3100** (cổng 3000 trên máy đã có app khác dùng), chỉ mở cho chính máy này.

**1. Tải code** (PowerShell):

```powershell
git clone -b claude/vigilant-sagan-0nxcu6 https://github.com/led14900/dich-thuat-ai.git C:\dich-thuat-ai
```

**2. Điền khoá và chạy:**

```powershell
cd C:\dich-thuat-ai; powershell -ExecutionPolicy Bypass -File .\setup-env.ps1
```

Script hỏi lần lượt `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AI_API_KEY` (gõ ẩn), có cấu hình SePay luôn không, rồi ghi vào `web\.env` và chạy `docker compose up -d --build`.
Chạy lại script bất cứ lúc nào để đổi khoá; bấm Enter để giữ giá trị đang có.

Lần đầu build mất vài phút. Xong thì mở `http://localhost:3100` trên máy để thử.
Hai container `dich-thuat-ai-web-1` và `dich-thuat-ai-worker-1` tự chạy lại khi Docker Desktop khởi động.

**3. Cloudflare:** Zero Trust → **Networks → Tunnels** → tunnel đang chạy trên máy này → **Public Hostname → Add**:
Subdomain `dich`, Domain `airender.vn`, Type `HTTP`, URL `localhost:3100` → Save. Không cần khởi động lại cloudflared.

**Google OAuth** (một lần): Google Cloud Console → APIs & Services → Credentials → *Create OAuth client ID* → Web application, Authorized redirect URI `https://dich.airender.vn/api/auth/callback/google`. Ở *OAuth consent screen* bấm **Publish** để mọi Gmail đăng nhập được.

**Cập nhật bản mới:**

```powershell
cd C:\dich-thuat-ai; git pull; docker compose up -d --build
```

**Sao lưu** database + file khách ra `C:\dich-thuat-ai\backup.tgz`:

```powershell
cd C:\dich-thuat-ai; docker run --rm -v dich-thuat-ai_dich-data:/data -v ${PWD}:/backup alpine tar czf /backup/backup.tgz -C / data
```

## Việc cần làm lần đầu sau khi chạy

1. Lần chạy đầu, web tự nạp 15 model chat với giá của ProxyAI (lấy ngày 16/12/2026). 12 model bật sẵn; tắt sẵn `gemini-4-argon` (Google đã chuyển sang Carbon) và 2 model deep research (không dùng để dịch). Danh sách nằm ở `MODEL_CATALOG` trong `server/db.js`. Web chỉ ghi vào model còn giá 0 và đang tắt, nên giá admin đã nhập được giữ nguyên.
2. Đăng nhập bằng `led14900@gmail.com` → **Quản trị → Model & giá** để xem, sửa giá, bật/tắt từng model.
3. Khi ProxyAI đổi giá: bấm **Dán bảng giá hàng loạt**, mỗi dòng `model_id giá_vào giá_ra` (USD / 1M token; dấu cách, tab, `|` hay dấu phẩy đều được) → **Cập nhật giá**. PDF/ảnh cần model có tick **Đọc được ảnh**.
4. **Quản trị → Cài đặt**: credit tặng khi đăng ký (mặc định 0,5), tỷ giá hiển thị, giới hạn file.
5. Cộng credit cho khách: **Quản trị → Người dùng** → chọn người → nhập số credit + ghi chú → **Cộng**.

## Vận hành

- Log: `docker compose logs -f web` và `docker compose logs -f worker`.
- Worker khởi động lại giữa chừng: job tự quay lại hàng đợi, trang đã dịch được giữ, không trừ tiền lần hai.
- `AI_REASONING_EFFORT` (mặc định `low`): Gemini 3/4 luôn "suy nghĩ", token suy nghĩ tính vào token ra — tức tiền khách trả. `low` đủ cho dịch.
- Chạy song song `WORKER_JOB_CONCURRENCY` (mặc định 2) job × `WORKER_UNIT_CONCURRENCY` (mặc định 3) trang. Giữ tích ≤ giới hạn `concurrency` của khoá proxy (xem `GET /v1/key`). Muốn đổi thì thêm dòng vào `web/.env`.

## Thử trên máy local không cần Google

`.env`: `NEXTAUTH_URL=http://localhost:3100`, `DEV_LOGIN=1`, chạy `npm run dev` + `npm run worker` trong `web/` → trang đăng nhập có ô nhập email bất kỳ. Chỉ hoạt động khi `NEXTAUTH_URL` là localhost.
Server AI giả lập để test không tốn tiền: `node test/mock-ai.js 4010` và `AI_BASE_URL=http://127.0.0.1:4010/v1`.

## Nạp tiền tự động qua SePay

Khách vào **Credit** → chọn số tiền → hiện mã VietQR (số tiền + nội dung `DICH000012` điền sẵn) → chuyển khoản → SePay báo webhook → credit được cộng sau vài giây, trang tự báo "Đã nhận tiền".
Credit cộng = số tiền VNĐ ÷ tỷ giá (Quản trị → Cài đặt → Giá nạp, mặc định 1.500đ / credit — khuyến mại "Nạp 100 credit chỉ 150k", giá gốc gạch ngang lấy từ Giá USD thị trường 26.000đ).

1. Đăng ký [my.sepay.vn](https://my.sepay.vn), liên kết tài khoản ngân hàng nhận tiền.
2. **Webhooks → Thêm webhook**:
   - URL: `https://dich.airender.vn/api/sepay/webhook`
   - Sự kiện: *Có tiền vào*
   - Chứng thực: **API Key** → tự đặt một chuỗi dài ngẫu nhiên.
3. Chạy lại `setup-env.ps1`, chọn `y` ở câu hỏi SePay và điền, hoặc sửa tay `web/.env`:
   ```
   SEPAY_WEBHOOK_KEY=<chuỗi API Key ở bước 2>
   SEPAY_BANK=MBBank            # tên ngân hàng như SePay ghi: MBBank, Vietcombank, ACB, TPBank, ...
   SEPAY_ACCOUNT_NUMBER=0123456789
   SEPAY_ACCOUNT_NAME=NGUYEN VAN A
   ```
4. Thử: nạp 20.000đ bằng tài khoản của bạn, xem **Quản trị → Nạp tiền**.

Chưa điền đủ `SEPAY_BANK`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_WEBHOOK_KEY` thì trang Credit tự quay về hướng dẫn nạp tay.

An toàn: webhook sai khoá bị từ chối (401); mỗi giao dịch SePay chỉ cộng một lần; chỉ nhận tiền vào đúng số tài khoản đã cấu hình; khách ghi sai nội dung thì giao dịch nằm ở **Quản trị → Nạp tiền** với trạng thái *Chưa khớp mã* để bạn bấm **Gán cho user**.

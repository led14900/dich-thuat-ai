# Dịch AI — dich.airender.vn

Web dịch tài liệu trả theo credit (1 credit = 1 USD), đăng nhập bằng Gmail, gọi AI qua proxy OpenAI-compatible.
Tái sử dụng phần dịch của app desktop trong `../lib` (đọc trang PDF bằng model vision → Markdown → dịch → xuất Word).

```
web/
  app/            Next.js: trang chủ, /app (dịch), /app/jobs/[id], /app/billing, /admin, /api/*
  server/         db (SQLite), billing (credit, sổ cái, giá), ingest (nhận file), markdown-export
  worker/         tiến trình nền xử lý hàng đợi dịch
  deploy/         pm2, cloudflared, setup.sh
  data/           app.db + file người dùng (tự tạo, KHÔNG commit)
```

## Cách tính tiền

`credit trừ = token vào × giá vào + token ra × giá ra` (giá USD / 1M token admin nhập, hệ số lãi = 1).

- Trừ sau **mỗi trang/đoạn** theo `usage` proxy trả về. Proxy không trả usage thì ước lượng theo số ký tự để không bao giờ dịch miễn phí ngoài ý muốn.
- Giá được chốt vào job lúc tạo; admin đổi giá không ảnh hưởng job đang chạy.
- Hết credit giữa chừng: job dừng, phần đã dịch vẫn tải được; nạp thêm rồi bấm **Dịch tiếp** (không tính lại phần đã xong).
- Trang lỗi không tính tiền. Mọi thay đổi số dư nằm trong bảng `ledger`.
- Model giá 0 không bật được (tránh lỡ cho dịch miễn phí bằng tiền của bạn).

## Cài bằng Docker trên máy Airender (Windows + Docker Desktop)

Cần: **Docker Desktop** (chế độ WSL 2, mặc định) và **Git**. Chưa có Git thì mở PowerShell chạy `winget install Git.Git` rồi mở lại PowerShell.
Không cần cài Node.js hay poppler: mọi thứ nằm trong image.

Mở **PowerShell** và chạy lần lượt:

```powershell
cd C:\
git clone https://github.com/led14900/dich-thuat-ai.git
cd dich-thuat-ai
git checkout claude/vigilant-sagan-0nxcu6
copy web\.env.example web\.env
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
notepad web\.env
```

Dòng thứ 6 in ra một chuỗi ngẫu nhiên: dán vào `NEXTAUTH_SECRET=` trong Notepad, điền các biến còn lại (bảng bên dưới), lưu lại. Sau đó:

```powershell
docker compose up -d --build
docker compose logs -f
```

Thấy `worker sẵn sàng` và `Ready` là xong (Ctrl+C để thoát xem log, web vẫn chạy). Mở thử `http://localhost:3000` trên máy Airender.
Docker Desktop tự chạy lại web khi bật máy (Settings → General → *Start Docker Desktop when you sign in*).

Cập nhật bản mới:

```powershell
cd C:\dich-thuat-ai
git pull
docker compose up -d --build
```

Sao lưu dữ liệu (database + file khách) ra `C:\dich-thuat-ai\backup.tgz`:

```powershell
docker run --rm -v dich-thuat-ai_dich-data:/data -v ${PWD}:/backup alpine tar czf /backup/backup.tgz -C / data
```

## Cài trên VPS Linux không dùng Docker

Yêu cầu: Node.js ≥ 22.5, `poppler-utils` (script tự cài), pm2 (script tự cài).

```bash
git clone https://github.com/led14900/dich-thuat-ai.git
cd dich-thuat-ai && git checkout claude/vigilant-sagan-0nxcu6
cd web && bash deploy/setup.sh      # lần 1: tạo .env rồi dừng
nano .env                           # điền khoá (xem dưới)
bash deploy/setup.sh                # lần 2: cài, test, build, chạy bằng pm2
pm2 startup                         # làm theo lệnh nó in ra
```

Cập nhật về sau: `git pull && bash deploy/setup.sh`.

### .env

| Biến | Lấy ở đâu |
| --- | --- |
| `NEXTAUTH_URL` | `https://dich.airender.vn` |
| `NEXTAUTH_SECRET` | script tự tạo |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials → *Create OAuth client ID* → Web application. **Authorized redirect URI:** `https://dich.airender.vn/api/auth/callback/google`. Ở *OAuth consent screen* chọn External và bấm Publish để mọi Gmail đăng nhập được. |
| `ADMIN_EMAILS` | `led14900@gmail.com` |
| `AI_BASE_URL` | `https://par.airender.vn/v1` |
| `AI_API_KEY` | khoá `par_…` |
| `SEPAY_*`, `PAYMENT_PREFIX` | xem mục *Nạp tiền tự động qua SePay* |

## Cloudflare Tunnel → dich.airender.vn

Web chỉ nghe ở `127.0.0.1:3000` (không mở cổng ra internet), tunnel đưa ra ngoài.

**Tunnel chạy bằng token** (cài bằng lệnh `cloudflared service install <token>`): vào Cloudflare **Zero Trust → Networks → Tunnels** → chọn tunnel đang chạy trên máy → **Public Hostname → Add**:
Subdomain `dich`, Domain `airender.vn`, Service `HTTP` → URL tuỳ nơi cloudflared đang chạy:

| cloudflared chạy ở đâu | URL |
| --- | --- |
| Cài thẳng trên Windows hoặc trong WSL | `localhost:3000` |
| Là một container Docker khác (compose khác) | `host.docker.internal:3000` |
| Dùng service `cloudflared` có sẵn trong docker-compose.yml này (`docker compose --profile tunnel up -d`, cần `CF_TUNNEL_TOKEN=...` trong file `.env` ở thư mục gốc) | `web:3000` |

Lưu là xong, không cần khởi động lại gì.

**Tunnel chạy bằng file cấu hình**: thêm khối trong `deploy/cloudflared-config.example.yml` vào `~/.cloudflared/config.yml` (trước dòng `http_status:404`), rồi:

```bash
cloudflared tunnel route dns <tên-tunnel> dich.airender.vn
sudo systemctl restart cloudflared
```

## Việc cần làm lần đầu sau khi chạy

1. Đăng nhập bằng `led14900@gmail.com` → **Quản trị → Model & giá**.
2. Bấm **Lấy danh sách từ nhà cung cấp** (gọi `GET /v1/models`, kèm số dư khoá `GET /v1/key`). Nếu proxy trả giá kèm danh sách thì giá được điền luôn.
3. Nhập giá: bấm **Dán bảng giá hàng loạt**, copy bảng giá trên trang proxyai.mailpilot.vn dán vào, mỗi dòng `model_id giá_vào giá_ra` (USD / 1M token; dấu cách, tab, `|` hay dấu phẩy đều được), tick **Bật luôn** → **Cập nhật giá**. Sửa từng model sau bằng nút **Sửa**. PDF/ảnh cần model có tick **Đọc được ảnh** (Gemini, GPT đều đọc được).
4. **Quản trị → Cài đặt**: credit tặng khi đăng ký (mặc định 0,5), tỷ giá hiển thị, giới hạn file.
5. Cộng credit cho khách: **Quản trị → Người dùng** → chọn người → nhập số credit + ghi chú → **Cộng**.

## Vận hành

- Log: `pm2 logs dich-web`, `pm2 logs dich-worker`.
- Sao lưu: thư mục `web/data/` (`app.db` + file khách). Sao lưu DB đang chạy an toàn: `sqlite3 data/app.db ".backup backup.db"`.
- Worker khởi động lại giữa chừng: job tự quay lại hàng đợi, trang đã dịch được giữ, không trừ tiền lần hai.
- `AI_REASONING_EFFORT=low` (mặc định): Gemini 3/4 luôn "suy nghĩ" và token suy nghĩ tính vào token ra — tức tiền khách trả. `low` đủ cho dịch thuật.
- Chạy song song: `WORKER_JOB_CONCURRENCY` job × `WORKER_UNIT_CONCURRENCY` trang. Giữ tích ≤ giới hạn `concurrency` của khoá proxy (xem `GET /v1/key`).

## Thử trên máy local không cần Google

`.env`: `NEXTAUTH_URL=http://localhost:3000`, `DEV_LOGIN=1` → trang đăng nhập có ô nhập email bất kỳ. Chỉ hoạt động khi `NEXTAUTH_URL` là localhost.
Server AI giả lập để test không tốn tiền: `node test/mock-ai.js 4010` và `AI_BASE_URL=http://127.0.0.1:4010/v1`.

## Nạp tiền tự động qua SePay

Khách vào **Credit** → chọn số tiền → hiện mã VietQR (số tiền + nội dung `DICH000012` điền sẵn) → chuyển khoản → SePay báo webhook → credit được cộng sau vài giây, trang tự báo "Đã nhận tiền".
Credit cộng = số tiền VNĐ ÷ tỷ giá (Quản trị → Cài đặt, mặc định 26.000đ / credit).

1. Đăng ký [my.sepay.vn](https://my.sepay.vn), liên kết tài khoản ngân hàng nhận tiền.
2. **Webhooks → Thêm webhook**:
   - URL: `https://dich.airender.vn/api/sepay/webhook`
   - Sự kiện: *Có tiền vào*
   - Chứng thực: **API Key** → tự đặt một chuỗi dài ngẫu nhiên.
3. Điền vào `web/.env` rồi `docker compose up -d`:
   ```
   SEPAY_WEBHOOK_KEY=<chuỗi API Key ở bước 2>
   SEPAY_BANK=MBBank            # tên ngân hàng như SePay ghi: MBBank, Vietcombank, ACB, TPBank, ...
   SEPAY_ACCOUNT_NUMBER=0123456789
   SEPAY_ACCOUNT_NAME=NGUYEN VAN A
   PAYMENT_PREFIX=DICH
   ```
4. Thử: nạp 20.000đ bằng tài khoản của bạn, xem **Quản trị → Nạp tiền**.

Chưa điền đủ `SEPAY_BANK`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_WEBHOOK_KEY` thì trang Credit tự quay về hướng dẫn nạp tay.

An toàn: webhook sai khoá bị từ chối (401); mỗi giao dịch SePay chỉ cộng một lần; chỉ nhận tiền vào đúng số tài khoản đã cấu hình; khách ghi sai nội dung thì giao dịch nằm ở **Quản trị → Nạp tiền** với trạng thái *Chưa khớp mã* để bạn bấm **Gán cho user**.

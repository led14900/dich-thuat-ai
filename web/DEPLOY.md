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

## Cài trên VPS (Linux)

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
| `AI_BASE_URL` | Base URL của proxy, có `/v1` ở cuối. Tài liệu tích hợp ghi `https://par.airender.vn/v1`; nếu proxy của bạn là `proxyai.mailpilot.vn` thì `https://proxyai.mailpilot.vn/v1`. |
| `AI_API_KEY` | khoá `par_…` |

## Cloudflare Tunnel → dich.airender.vn

Web chỉ nghe ở `127.0.0.1:3000` (không mở cổng ra internet), tunnel đưa ra ngoài.

**Tunnel chạy bằng token** (cài bằng lệnh `cloudflared service install <token>`): vào Cloudflare **Zero Trust → Networks → Tunnels** → chọn tunnel đang chạy trên VPS → **Public Hostname → Add**:
Subdomain `dich`, Domain `airender.vn`, Service `HTTP` → `127.0.0.1:3000`. Lưu là xong, không cần khởi động lại gì.

**Tunnel chạy bằng file cấu hình**: thêm khối trong `deploy/cloudflared-config.example.yml` vào `~/.cloudflared/config.yml` (trước dòng `http_status:404`), rồi:

```bash
cloudflared tunnel route dns <tên-tunnel> dich.airender.vn
sudo systemctl restart cloudflared
```

## Việc cần làm lần đầu sau khi chạy

1. Đăng nhập bằng `led14900@gmail.com` → **Quản trị → Model & giá**.
2. Bấm **Lấy danh sách từ nhà cung cấp** (gọi `GET /v1/models`, kèm số dư khoá `GET /v1/key`).
3. Với từng model muốn bán: **Sửa** → nhập giá vào/ra đúng như proxy tính bạn (USD / 1M token) → tick **Bật**. PDF/ảnh cần model có tick **Đọc được ảnh** (Gemini, GPT đều đọc được).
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

## Sắp làm

- Nạp tự động qua SePay: sổ cái đã có `topup(userId, amount, ref)` với `ref` = mã giao dịch ngân hàng (UNIQUE, webhook gửi lặp không cộng trùng). Còn thiếu route webhook + mã nội dung chuyển khoản theo user + trang QR.

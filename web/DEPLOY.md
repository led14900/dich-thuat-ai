# Dịch AI: bản web

Web dịch tài liệu trả theo credit (1 credit = 1 USD), đăng nhập bằng Gmail, gọi AI qua proxy OpenAI-compatible.
Tái sử dụng phần dịch của app desktop trong `../lib` (đọc trang PDF bằng model vision → Markdown → dịch → xuất Word).

```
web/
  app/            Next.js: trang công khai, /app (dịch), /app/jobs/[id], /app/cabin, /app/video, /app/billing, /admin, /api/*
  server/         db (SQLite), billing (credit, sổ cái, giá), ingest (nhận file), retention (xoá tài liệu), payments (SePay), video; cabin/ (relay giọng nói)
  worker/         tiến trình nền xử lý hàng đợi dịch (tài liệu: index.js; lồng tiếng video: video.js)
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

Bản web hiện nằm ở nhánh `claude/vigilant-sagan-0nxcu6`. Khi nhánh này đã gộp vào `master` thì bỏ `-b claude/vigilant-sagan-0nxcu6` khỏi lệnh trên.

**2. Điền khoá và chạy:**

```powershell
cd C:\dich-thuat-ai; powershell -ExecutionPolicy Bypass -File .\setup-env.ps1
```

Script hỏi lần lượt `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AI_API_KEY` (gõ ẩn), có cấu hình SePay luôn không, rồi ghi vào `web\.env` và chạy `docker compose up -d --build`.
Chạy lại script bất cứ lúc nào để đổi khoá; bấm Enter để giữ giá trị đang có.

Lần đầu build mất vài phút. Xong thì mở `http://localhost:3100` trên máy để thử.
Hai container `dich-thuat-ai-web-1` và `dich-thuat-ai-worker-1` tự chạy lại khi Docker Desktop khởi động.

**3. Cloudflare:** Zero Trust → **Networks → Tunnels** → tunnel đang chạy trên máy này → **Public Hostname → Add**:
Subdomain và Domain là địa chỉ web của bạn (viết tắt `<địa-chỉ-web>` ở dưới), Type `HTTP`, URL `localhost:3100` → Save. Không cần khởi động lại cloudflared.
Địa chỉ này chỉ khai báo ở `NEXTAUTH_URL` trong `web/.env`. Đổi địa chỉ thì sửa ba nơi: `NEXTAUTH_URL` (rồi `docker compose up -d`), redirect URI của Google, URL webhook SePay. Bỏ trống `NEXTAUTH_URL` thì web dùng `http://localhost:3100` và ghi cảnh báo vào log.

**Google OAuth** (một lần): Google Cloud Console → APIs & Services → Credentials → *Create OAuth client ID* → Web application, Authorized redirect URI `https://<địa-chỉ-web>/api/auth/callback/google`. Ở *OAuth consent screen* bấm **Publish** để mọi Gmail đăng nhập được.

**Cập nhật bản mới:**

```powershell
cd C:\dich-thuat-ai; git pull; docker compose up -d --build
```

**App Android Dịch Cabin (APK):** file APK nằm trong volume dữ liệu, không nằm trong repo. Chép (hoặc chép đè bản mới) rồi không cần build lại:

```powershell
cd C:\dich-thuat-ai; docker compose exec -u root web mkdir -p /data/apps; docker cp .\DichCabin-v1.8.8.apk dich-thuat-ai-web-1:/data/apps/dich-cabin.apk; docker compose exec -u root web chown -R node:node /data/apps
```

Có file thì nút "Tải APK" hiện ở banner, trang `/dich-cabin` và thẻ Dịch Cabin trong mục "Hệ sinh thái" (link `/tai/dich-cabin.apk`). Chưa có file thì các nút đó dẫn sang trang giới thiệu `/dich-cabin`.

**Sao lưu** database (và khoá phiên `.nextauth-secret`, file của job chưa xoá) ra thư mục **ngoài** repo, ví dụ `C:\backup-dich`.
Dừng hai container trước để file SQLite không đang ghi dở, chụp xong chạy lại:

```powershell
mkdir C:\backup-dich -Force; cd C:\dich-thuat-ai; docker compose stop
docker run --rm -v dich-thuat-ai_dich-data:/data -v C:\backup-dich:/backup alpine tar czf /backup/dich-$(Get-Date -Format yyyyMMdd).tgz -C / data
docker compose start
```

Bản sao lưu có thể còn tài liệu, video và phụ đề của khách chưa tới hạn xoá (kể cả trong SQLite), cookie YouTube nếu đặt trong `/data`, và khoá ký phiên đăng nhập: giữ ở nơi chỉ bạn truy cập được, xoá bản cũ định kỳ (VD giữ 7 bản gần nhất).

**Dọn dữ liệu cũ còn sót** (chạy một lần). Bản hiện tại ghi đè ngay nội dung đã xoá, nhưng nội dung xoá trước đó có thể còn dấu vết trong file database và trong các bản sao lưu cũ. Cập nhật web lên bản mới rồi làm lần lượt; web ngừng vài phút. Bước nào báo lỗi thì dừng ở đó, chạy `docker compose start`, chưa xoá bản sao lưu nào.

```powershell
# 1. Dừng web, sao lưu phòng khi hỏng
mkdir C:\backup-dich -Force; cd C:\dich-thuat-ai; docker compose stop
docker run --rm -v dich-thuat-ai_dich-data:/data -v C:\backup-dich:/backup alpine tar czf /backup/dich-truoc-don.tgz -C / data
```

```powershell
# 2. Dọn database (phải thấy "Đã dọn xong ... Kiểm tra: ok.")
docker compose run --rm --no-deps worker node scripts/vacuum.js
```

```powershell
# 3. Sao lưu bản đã dọn, chạy lại web
docker run --rm -v dich-thuat-ai_dich-data:/data -v C:\backup-dich:/backup alpine tar czf /backup/dich-sau-don.tgz -C / data
docker compose start
```

Mở web, đăng nhập, xem số dư và một tài liệu cũ. Ổn thì mới xoá các bản sao lưu cũ. Xem danh sách sẽ xoá trước:

```powershell
# 4a. Chỉ xem, chưa xoá
Get-ChildItem C:\backup-dich\dich-*.tgz | Where-Object Name -ne 'dich-sau-don.tgz'
```

```powershell
# 4b. Xoá thật (không lấy lại được)
Get-ChildItem C:\backup-dich\dich-*.tgz | Where-Object Name -ne 'dich-sau-don.tgz' | Remove-Item
```

Bản sao lưu đã chép sang ổ khác hoặc lên đám mây thì xoá riêng ở đó.

## Việc cần làm lần đầu sau khi chạy

1. Lần chạy đầu, web tự nạp 15 model chat với giá của ProxyAI (lấy ngày 16/12/2026). 12 model bật sẵn; tắt sẵn `gemini-4-argon` (Google đã chuyển sang Carbon) và 2 model deep research (không dùng để dịch). Danh sách nằm ở `MODEL_CATALOG` trong `server/db.js`. Web chỉ ghi vào model còn giá 0 và đang tắt, nên giá admin đã nhập được giữ nguyên.
2. Đăng nhập bằng email quản trị (`ADMIN_EMAILS` trong `web/.env`, cách nhau dấu phẩy) → **Quản trị → Model & giá** để xem, sửa giá, bật/tắt từng model.
3. Khi ProxyAI đổi giá: bấm **Sửa** ở từng model và nhập giá mới (USD / 1M token). PDF/ảnh cần model có tick **Đọc được ảnh**.
4. **Quản trị → Cài đặt**: credit tặng khi đăng ký (mặc định 5), tỷ giá hiển thị, giới hạn file.
5. Cộng credit cho khách: **Quản trị → Người dùng** → chọn người → nhập số credit + ghi chú → **Cộng**.

## Vận hành

- Trang chủ và các trang giới thiệu là trang dựng sẵn, làm mới mỗi 5 phút, khi web khởi động và ngay khi lưu cài đặt hoặc giá trong Quản trị.
- Log: `docker compose logs -f web` và `docker compose logs -f worker`.
- Worker khởi động lại giữa chừng: job tự quay lại hàng đợi, trang đã dịch được giữ, không trừ tiền lần hai.
- Chỉ chạy **một** tiến trình worker (mỗi lần khởi động, worker đưa mọi job đang chạy về hàng đợi). Muốn nhanh hơn thì tăng số job/trang song song bên dưới, đừng chạy thêm worker.
- Mỗi tài khoản chạy một job một lúc; job thứ hai của cùng người chờ job trước xong.
- Trang lỗi không tính tiền. Job có trang lỗi kết thúc ở trạng thái lỗi và giữ file gốc tới hạn xoá để khách bấm **Dịch tiếp** thử lại riêng các trang đó.
- `WORKER_MAX_OUTPUT_TOKENS` (tuỳ chọn): giới hạn token ra mỗi lượt gọi AI. Mặc định 16384 (trang dày nhất đo được ~3,6k token); 0 = giới hạn của thư viện (65535). Khi hết credit giữa chừng, tài khoản có thể âm: worker chỉ giữ chỗ theo chi phí *ước tính* mỗi trang, nên mức âm tối đa xấp xỉ chi phí các trang đang chạy song song (tối đa `WORKER_UNIT_CONCURRENCY` trang, mỗi trang tới 2 lượt gọi), cộng phí Dịch Cabin nếu cùng tài khoản đang dùng. Trang thật đắt hơn ước tính thì âm nhiều hơn.
- `AI_REASONING_EFFORT` (mặc định `low`): Gemini 3/4 luôn "suy nghĩ", token suy nghĩ tính vào token ra — tức tiền khách trả. `low` đủ cho dịch. `none` được gửi nguyên (tắt suy nghĩ ở model hỗ trợ); `omit` thì không gửi tham số này (dùng khi proxy/model báo lỗi vì không nhận `reasoning_effort`).
- Thiếu `AI_BASE_URL` / `AI_API_KEY`: worker không dịch nhưng vẫn chạy để xoá tài liệu quá hạn (xem log worker).
- `CABIN_TEXT_REASONING` (mặc định `minimal`): mức suy nghĩ của model chữ dịch phụ đề Dịch Cabin. `omit` thì không gửi tham số.
- Chạy song song `WORKER_JOB_CONCURRENCY` (mặc định 2) job × `WORKER_UNIT_CONCURRENCY` (mặc định 3) trang. Giữ tích ≤ giới hạn `concurrency` của khoá proxy (xem `GET /v1/key`). Muốn đổi thì thêm dòng vào `web/.env`.

## Thử trên máy local không cần Google

`.env`: `NEXTAUTH_URL=http://localhost:3100`, `DEV_LOGIN=1`, chạy `npm run dev` + `npm run worker` trong `web/` → trang đăng nhập có ô nhập email bất kỳ. Chỉ hoạt động khi `NEXTAUTH_URL` là localhost.
Server AI giả lập để test không tốn tiền: `node test/mock-ai.js 4010` và `AI_BASE_URL=http://127.0.0.1:4010/v1`.

## Dịch Cabin trực tiếp trên web

**Triển khai:** vẫn dùng lệnh cập nhật bản mới ở trên. Web chạy `node server.js`, không dùng `next start` vì cần nhận WebSocket tại `/api/cabin/ws` cùng cổng với Next. Giữ nguyên `localhost:3100` → cổng `3000` trong container và Cloudflare Tunnel. Nếu có proxy khác ở giữa, phải chuyển tiếp WebSocket Upgrade, cookie và Origin. Chỉ chạy **một tiến trình web** trên mỗi database: danh sách phiên trong RAM dùng chung với API quản trị. Worker vẫn chạy riêng.

- Kiểm tra `web/.env`: `NEXTAUTH_URL=https://<địa-chỉ-web>`, `AI_BASE_URL=https://par.airender.vn/v1`, `AI_API_KEY` có quyền Live và đủ ngân sách. Đổi khoá bằng `setup-env.ps1`. Không đưa khoá vào biến `NEXT_PUBLIC_*`, URL hay trình duyệt. Không bật `DEV_LOGIN` hoặc đặt `CABIN_UPSTREAM_URL` trên máy thật.
- **Quản trị → Cabin**: mặc định bật, hệ số giá 1, tối đa 3 phiên toàn hệ thống, 1 phiên/tài khoản, 60 phút/phiên, dừng sau 120 giây không nhận audio. Chừa đủ hạn mức kết nối của khoá cho cả worker. Tắt tính năng để chặn phiên mới; muốn kết thúc ngay phiên đang chạy, dùng nút Dừng.
  - **Micro**: model hội thoại `cabin_model` (mặc định `google/gemini-live-1`), phiên dịch theo câu như ứng dụng Android. Model dịch đồng thời `*-live-translate` không dùng vì ra từng cụm 2–3 giây. Chọn model song công (`*duplex*`) thì máy chủ không gửi cài đặt VAD (Google từ chối).
  - **Âm thanh tab**: mặc định chạy **phụ đề** (`cabin_tab_pipeline = subtitle`): `google/gemini-transcribe-live-1` chép lời, rồi model chữ `google/gemini-3.5-flash-lite` dịch từng đoạn. Giá mỗi phút = giá phút chép lời + phí token dịch ước tính (16k token vào, 3k token ra mỗi phút), nhân hệ số giá. Chuyển sang **giọng đọc** (dùng model hội thoại như micro) ở mục "Âm thanh tab" trong Quản trị → Cabin.
- Giá lấy từ `/v1/live/models` (cache 10 phút trong RAM). Nếu lỗi, dùng bảng giá gần nhất; chưa có giá thì không mở phiên. Thu trước từng phút từ `setup_complete`, kể cả thời gian nối lại. Chốt theo khối 10 giây, hoàn phần dư. Máy chủ chỉ lưu thông tin phiên và sổ credit, không lưu âm thanh hay nội dung lời nói.
- Khi cập nhật, nên đợi hết phiên. `SIGTERM` chốt và hoàn tiền trước khi thoát (giới hạn 10 giây). Nếu web bị tắt đột ngột, lần khởi động sau đánh dấu phiên treo là `server_restart`, không hoàn phút đã trả.

**Dò ProxyAI trên Airender** (tốn khoảng 0,04 USD): chạy ngay trong container web, không cần cài Node hay ffmpeg trên Windows. Không truyền file thì script nhờ TTS của ProxyAI đọc một câu tiếng Việt mẫu:

```powershell
cd C:\dich-thuat-ai; docker compose exec web node scripts/probe-live.js
```

Muốn dùng file riêng: chép WAV PCM16 mono (tần số bất kỳ 8–192 kHz) vào container rồi truyền đường dẫn làm tham số. Script in bảng model, gửi tối đa 10 giây rồi 3 giây im lặng và `media_end`, đợi 5 giây rồi đóng. Kiểm tra `transcription.text`, `finished`, các khung sau `media_end` và mã đóng (1000 là tốt). Đầu ra đã rút gọn `data` và che khoá/token nhưng **có lời nói**, không đưa vào repo hay log công khai.

**Thử không tốn phí** (Linux, trong `web/`): `npm test`, `npm run build`, rồi `node test/cabin-production.js`. Script cuối tự chạy mock và web production trên các cổng trống, đăng nhập thử, dùng client `ws`, kiểm tra quản trị và hoàn tiền khi nhận `SIGTERM`. Dành riêng `/tmp/cabin-a-data` cho thử nghiệm. Nếu thử giao diện thủ công, chạy `node test/mock-live-upstream.js 3211`; ở terminal khác chạy `npm run dev` với `PORT=3212`, `NEXTAUTH_URL=http://localhost:3212`, `DEV_LOGIN=1`, `NEXTAUTH_SECRET=x`, `DATA_DIR=/tmp/cabin-a-data`, `AI_API_KEY=mock-only`, `AI_BASE_URL=http://127.0.0.1:3211/v1` (dịch chữ của tab phụ đề gọi địa chỉ này) và `CABIN_UPSTREAM_URL=ws://127.0.0.1:3211/v1/live`. Chỉ thử trên máy riêng; mock trả chữ mẫu và PCM im lặng.

## Lồng tiếng video

Thiết kế và hợp đồng API: `docs/video/THIET-KE.md`. Khách dán link YouTube hoặc tải video/âm thanh lên; worker chép lời,
dịch, (tuỳ chọn) đọc bằng giọng AI và ghép mp4, **cuốn chiếu từng phần** (mặc định 5 phút) để khách xem ngay phần đầu.
Code: `server/video.js` (kiểm link, báo giá, tạo job, Range, ack), `worker/video.js` (quy trình), `app/api/video/*`.

- **Công cụ trong image Docker**: `ffmpeg`/`ffprobe` (apt) và `yt-dlp` (bản chạy độc lập chính thức tải từ GitHub lúc build,
  `/usr/local/bin/yt-dlp`). Cả web (báo giá, đọc thông tin YouTube) và worker đều cần.
  - YouTube đổi cách chặn thường xuyên, nên cập nhật yt-dlp: build lại image không dùng cache (`docker compose build --no-cache; docker compose up -d`,
    `--pull` thôi không đủ vì bước tải yt-dlp vẫn lấy từ cache); hoặc thêm `YTDLP_AUTO_UPDATE=1` vào `web/.env` để mỗi lần container khởi động tự chạy `yt-dlp -U`;
    hoặc cập nhật ngay không khởi động lại: `docker compose exec -u root worker yt-dlp -U` (và `web`). Ghim phiên bản:
    `docker compose build --build-arg YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/download/<phiên bản>/yt-dlp_linux` (máy ARM64: `yt-dlp_linux_aarch64`)
    rồi `docker compose up -d`; lần build sau phải truyền lại tham số này, và đừng bật `YTDLP_AUTO_UPDATE` khi đã ghim.
  - `YTDLP_EXTRA_ARGS` (mặc định trong image `--js-runtimes node`: YouTube cần chạy JavaScript, image có Node): tham số thêm
    cho mọi lần gọi yt-dlp; đặt trong `.env` là thay hẳn mặc định, nên giữ lại `--js-runtimes node`, VD thêm `--proxy …` hay `--cookies /data/yt-cookies.txt` khi YouTube chặn máy chủ (file cookie là phiên đăng nhập:
    dùng tài khoản phụ, và nhớ nó nằm trong bản sao lưu `/data`; yt-dlp ghi lại file này sau mỗi lần gọi).
    `YTDLP_BIN`: đường dẫn yt-dlp khác (test dùng `test/fake-yt-dlp.js`). Chạy ngoài Docker thì tự cài ffmpeg và yt-dlp vào PATH.
- **Quản trị → Cài đặt → Lồng tiếng video**: độ dài tối đa (`video_max_minutes`, 120 phút), dung lượng tải lên
  (`video_max_upload_mb`, 500 MB; file gửi trong một request, nên qua Cloudflare gói Free/Pro (giới hạn 100 MB mỗi request) hãy đặt
  ≤ 95 MB, gói Business 200 MB), độ dài mỗi phần (`video_part_seconds`, 300 giây, 60–600), model dịch
  (`video_text_model`, mặc định `google/gemini-3.5-flash-lite`, giá lấy ở Model & giá), model chép lời
  (`video_transcribe_model`, `google/gemini-transcribe-1`), model giọng AI (`video_tts_model`, `google/gemini-3.8-flash-tts`),
  giá chép lời (2,5 / 15 USD mỗi 1M token vào/ra; âm thanh 25 token/giây = 0,225 USD/giờ phần vào, cộng chữ ra ≈ 0,43 USD/giờ tổng), giá giọng AI (0,5 / 10: chữ vào, âm thanh ra
  tính 25 token/giây — kiểm lại với bảng giá ProxyAI), hệ số giá bán `video_markup` (1).
- **Tính tiền**: báo giá theo độ dài lúc tạo (số dư phải đủ, thiếu thì báo 402); tiền thật trừ khi **mỗi phần** xong (một dòng
  sổ cái `charge`, ref `video:<job>:<phần>`, không trừ hai lần khi worker chạy lại). Huỷ/hết credit giữa chừng: chỉ trả các phần đã xong.
  Phần lỗi thử lại 2 lần, vẫn lỗi thì bỏ qua (không tính tiền), job xong kèm cảnh báo. Dùng phụ đề sẵn có của YouTube thì không tính phí chép lời.
- **Lưu trữ**: file tải lên, âm thanh/video tải từ YouTube và file trung gian (`data/jobs/<id>/work`) xoá ngay khi job kết thúc.
  Kết quả từng phần (phụ đề trong `video_parts.cues_json`, `data/jobs/<id>/parts/p<n>.m4a|.mp4`) chờ trình duyệt lưu rồi `POST /api/video/:id/ack` xoá ngay;
  không ai lấy thì xoá sau `video_result_ttl_hours` tính từ lúc phần xong (mặc định 2 giờ, tối đa 6, Quản trị → Cài đặt). Máy chủ không giữ file ghép trọn bộ.
  Hạn tính riêng cho từng phần: video dài (tách nhạc, VieNeu, chờ duyệt) có thể chạy quá 2 giờ, khách cần mở trang video để trình duyệt
  lưu dần từng phần. Đĩa cần trống khi chạy: file gốc + file trung gian của các phần đang chạy (tách nhạc tạo WAV lớn)
  + kết quả các phần chưa ack (mp4 720p, m4a); file gốc và trung gian xoá khi job kết thúc.
- **Tách nhạc nền** (Demucs `htdemucs`, 2 luồng giọng/nhạc): khách chọn khi tạo video giọng AI; giọng sạch dùng để chép lời,
  nhạc nền trộn với giọng lồng tiếng (bỏ giọng gốc). Image cài sẵn bản PyTorch CPU (nặng thêm ~1 GB); máy chủ không có GPU
  nên chạy hoàn toàn bằng CPU, mỗi phần có thể lâu hơn vài phút. Không tốn credit AI. Tắt cho khách: Quản trị → Cài đặt →
  `video_separation` = 0. Không cài vào image: `WITH_DEMUCS=0` trong `.env` ở thư mục gốc repo rồi build lại.
  Biến: `VIDEO_DEMUCS_BIN` (đường dẫn lệnh demucs khi chạy ngoài Docker), `VIDEO_DEMUCS_MODEL` (mặc định `htdemucs`),
  `VIDEO_FFMPEG_THREADS` (số luồng CPU cho ffmpeg và Demucs, mặc định một nửa số nhân).
- **Chỉnh âm lượng khi xem**: mỗi phần giọng AI có thêm `p<n>.voice.m4a` (chỉ giọng lồng tiếng) và `p<n>.bg.m4a`
  (nhạc nền/tiếng gốc), trình duyệt tự trộn theo hai thanh kéo. Xoá khi trình duyệt ack như các file khác.
- **Giọng Việt - VieNeu** (VieNeu-TTS v3 Turbo, Apache 2.0): khách chọn "Giọng Việt - VieNeu" khi dịch sang tiếng Việt,
  tính credit giọng như Giọng AI (Gemini); bật `video_vieneu_respell` thì cộng thêm phí model dịch gợi ý cách đọc cho các câu có từ cần phiên âm. Chạy **một** dịch vụ API VieNeu trên
  máy chủ, mọi ứng dụng dùng chung:
  - Đã cài VieNeu trên Windows (tiết kiệm đĩa nhất, không thêm image): trong thư mục VieNeu-TTS chạy
    `$env:HOST="0.0.0.0"; $env:PORT="8000"; uv run python -m apps.openai_speech` (để chạy nền: Task Scheduler lúc khởi động).
    Chưa cài: `docker compose -f docker/docker-compose.yml --profile api-cpu up -d` trong repo VieNeu-TTS.
  - Kiểm tra: mở `http://localhost:8000/health`. Ứng dụng chạy thẳng trên Windows gọi `http://localhost:8000/v1`.
  - Dịch AI: thêm `VIENEU_URL=http://host.docker.internal:8000/v1` vào `web/.env` rồi `docker compose up -d`.
    Nếu đặt `VIENEU_API_KEY` cho VieNeu thì ghi cùng khoá vào `web/.env`. Đừng mở cổng 8000 ra internet (tường lửa Windows); nên đặt `VIENEU_API_KEY` để máy khác trong mạng LAN không gọi được.
  - Quản trị → Cài đặt (công tắc): `video_vieneu`, `video_vieneu_respell` (AI gợi ý cách đọc từ tiếng Anh, tên riêng, viết tắt
    trước khi đọc; phụ đề giữ nguyên), `video_vieneu_clone` (giọng riêng: chỉ từ đoạn ghi âm khách tự ghi/tải lên và xác nhận là giọng của chính mình, không lấy
    giọng trong video; mẫu `voice-ref.wav` xoá khi job kết thúc, nhưng VieNeu giữ giọng đã tạo trong bộ nhớ tới khi khởi động lại
    dịch vụ VieNeu vì API chưa có lệnh xoá). Khách có thể duyệt/sửa cách đọc từng phần trên trang video
    (chờ tối đa 5 phút, `VIDEO_REVIEW_WAIT_MS`, rồi tự đọc theo gợi ý) và giữ Từ điển cách đọc riêng trong trình duyệt. CPU đọc khoảng 2 lần nhanh hơn thời gian thực, một câu một lúc, nên worker đọc lần lượt.
  - VieNeu tắt hoặc lỗi: phần đó báo "Máy đọc giọng Việt (VieNeu) đang không chạy", thử lại được, không trừ tiền phần lỗi.
- Video cùng hàng đợi với tài liệu: tối đa 10 việc chờ mỗi tài khoản, mỗi tài khoản chạy một việc một lúc.
  Giọng AI mã hoá lại video 720p (libx264 veryfast) cho từng phần: tốn CPU, máy yếu thì chỉnh `WORKER_JOB_CONCURRENCY`.
- `VIDEO_TEXT_REASONING`: mức suy nghĩ model dịch phụ đề (mặc định `minimal` cho Gemini, `low` cho GPT; `omit` để không gửi).
- Netflix và dịch vụ có DRM bị từ chối ngay ở bước kiểm link (giao diện gợi ý Dịch Cabin âm thanh tab). Lỗi YouTube
  (riêng tư, giới hạn tuổi, chặn máy chủ) báo câu tiếng Việt và gợi ý tải file lên; chi tiết lỗi chỉ ở log.
- Test (`test/video.test.js`) dùng `mock-ai.js` (có `/audio/transcriptions`, `/audio/speech`) và `test/fake-yt-dlp.js`, cần ffmpeg.

## Nạp tiền tự động qua SePay

Khách vào **Credit** → chọn số tiền → hiện mã VietQR (số tiền + nội dung điền sẵn, VD `DICH000012 Q7KM`; 4 ký tự cuối đổi theo từng mã QR để đối soát) → chuyển khoản → SePay báo webhook → credit được cộng sau vài giây, trang tự báo "Đã nhận tiền".
Credit cộng = số tiền VNĐ ÷ tỷ giá (Quản trị → Cài đặt → Giá nạp, mặc định 1.500đ / credit — khuyến mại "Nạp 100 credit chỉ 150k").

1. Đăng ký [my.sepay.vn](https://my.sepay.vn), liên kết tài khoản ngân hàng nhận tiền.
2. **Webhooks → Thêm webhook**:
   - URL: `https://<địa-chỉ-web>/api/sepay/webhook`
   - Sự kiện: *Có tiền vào*
   - Chứng thực: **API Key** → tự đặt một chuỗi dài ngẫu nhiên.
3. Chạy lại `setup-env.ps1`, chọn `y` ở câu hỏi SePay và điền, hoặc sửa tay `web/.env`:
   ```
   SEPAY_WEBHOOK_KEY=<chuỗi API Key ở bước 2>
   # SEPAY_BANK: tên ngân hàng như SePay ghi, VD MBBank, Vietcombank, ACB, TPBank
   SEPAY_BANK=MBBank
   SEPAY_ACCOUNT_NUMBER=0123456789
   SEPAY_ACCOUNT_NAME=NGUYEN VAN A
   ```
4. Thử: nạp 20.000đ bằng tài khoản của bạn, xem **Quản trị → Nạp tiền**.

Chưa điền đủ `SEPAY_BANK`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_WEBHOOK_KEY` thì trang Credit tự quay về hướng dẫn nạp tay.

An toàn: webhook sai khoá bị từ chối (401); mỗi giao dịch SePay chỉ cộng một lần; chỉ nhận tiền vào đúng số tài khoản đã cấu hình; khách ghi sai nội dung thì giao dịch nằm ở **Quản trị → Nạp tiền** với trạng thái *Chưa khớp mã* để bạn bấm **Gán cho user**.

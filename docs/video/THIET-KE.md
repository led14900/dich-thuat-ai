# Thuyết minh video — thiết kế (12/2026)

Tính năng mới của Dịch AI: dán link YouTube hoặc tải video/âm thanh lên → máy chủ chép lời có mốc thời gian
→ dịch từng câu → trả phụ đề bản dịch, giọng thuyết minh, và video đã ghép tiếng thuyết minh.
**Tính năng riêng, tách hẳn khỏi Dịch Cabin**: trang riêng `/app/video`, mục menu riêng, tính tiền theo độ dài video,
luồng xử lý riêng (worker), không dùng relay/WebSocket Cabin. Dịch Cabin giữ nguyên cho dịch trực tiếp.
Khác Dịch Cabin (trực tiếp, có trễ): video có sẵn nên xử lý trước toàn bộ, phụ đề và giọng khớp đúng thời gian.

Chủ sản phẩm đã chốt:
- Nguồn: link YouTube (ưu tiên lấy phụ đề sẵn có của video; không có thì tải âm thanh bằng yt-dlp) + tải file lên.
  Netflix/dịch vụ có DRM: KHÔNG hỗ trợ, không tìm cách vượt DRM (giao diện gợi ý dùng Dịch Cabin âm thanh tab).
- Giọng thuyết minh: người dùng chọn giọng trình duyệt (miễn phí, chỉ phát trên trang) hoặc giọng AI (Gemini TTS, trả credit).
- Kết quả: trình phát xem kèm phụ đề + bật/tắt thuyết minh; tải .srt/.vtt (bản dịch hoặc song ngữ); tải .docx chép lời
  có mốc thời gian; với giọng AI: tải file thuyết minh .m4a và **video .mp4 đã ghép tiếng thuyết minh** (tiếng gốc hạ nhỏ,
  kèm phụ đề mềm).

## API ProxyAI dùng tới (đã thử thật 19/12/2026)
- `POST /v1/audio/transcriptions` (multipart, kiểu OpenAI): `model=google/gemini-transcribe-1`, `file` (mp3, m4a, wav,
  ogg, flac, aac, opus, webm, mp4; tối đa 100 MB), `language` (tuỳ chọn), `word_timestamps=true`,
  `response_format=verbose_json` → `{duration, text, segments:[{start,end,text}], words:[{word,start,end}], usage:{type:'duration',seconds}}`.
  Segment có thể dài cả đoạn (12 giây) nên phải tự cắt câu từ `words`. Giá: âm thanh 25 token/giây × $2.50/1M vào,
  chữ ra × $15/1M (≈ $0.43/giờ). File 13 giây mất ~45 giây xử lý: chạy nền, chia đoạn dài.
  Tham chiếu đầy đủ: `docs/cabin-live/proxyai-live-api.md` mục "Chép lời file ghi âm".
- `POST /v1/audio/speech` `{model:'google/gemini-3.8-flash-tts', input, voice:'Kore', response_format:'mp3'|'wav'}` → âm thanh.
- `POST /v1/chat/completions` model chữ để dịch (giống phụ đề Cabin: mặc định `google/gemini-3.5-flash-lite`).
- Node `fetch` trong container dev không qua proxy; test dùng mock (`web/test/mock-ai.js`), không gọi API thật.

## Hợp đồng dữ liệu (máy chủ ⇄ giao diện)
Job video là một dòng `jobs` với `kind='video'` (giữ chung sổ cái, hàng đợi, hạn mức 10 job, dọn 24 giờ), cột/bảng phụ do
phía máy chủ thêm bằng migration. Không lưu nội dung lời nói vào log.

`POST /api/video` (multipart): `url` (YouTube) HOẶC `file`; `sourceLang` ('auto' hoặc mã), `targetLang` (tên như job tài liệu,
dùng chung danh sách LANGUAGES), `voice`: `'none'|'browser'|'ai'`, `aiVoice` (tên giọng, mặc định 'Kore'),
`requestId` (chống gửi lặp). Trả `{jobId, estimateMicro, durationSec}` hoặc `{error}` (400/402/429).

`GET /api/video/estimate?url=…` hoặc `?durationSec=…&voice=…` → `{durationSec, title?, hasCaptions?, estimateMicro}`.

`GET /api/video/:id` → `{ job: { id, status: 'queued'|'running'|'done'|'failed'|'canceled', stage: 'fetch'|'transcribe'|
'translate'|'voice'|'mux'|'done', progress (0..1), source: {kind:'youtube', videoId, url, title} | {kind:'file', name, mime},
duration_sec, source_lang, target_lang, voice, cost_micro, estimate_micro, error, created_at, finished_at,
files: { audio: bool, video: bool } }, cues?: [{ i, start, end, text, translated }] }`
(cues có khi status='done'; start/end tính bằng giây, số thực).

`GET /api/video/:id/export?format=srt|vtt|docx&mode=translated|bilingual` → file tải về.
`GET /api/video/:id/audio` → .m4a thuyết minh (chỉ giọng AI). `GET /api/video/:id/media` → .mp4 đã ghép (chỉ giọng AI;
có Range để tua). `POST /api/video/:id/cancel`, `DELETE /api/video/:id`. `GET /api/video?page=` → danh sách của người dùng.

Trình duyệt lưu bản `cues` + thông tin nguồn vào IndexedDB (như tài liệu) để xem lại sau khi máy chủ đã dọn (24 giờ);
.srt/.vtt dựng được ngay ở trình duyệt từ cues. File video gốc người dùng tải lên: trình phát dùng `URL.createObjectURL`
của file trong phiên; xem lại sau thì chọn lại file (khớp tên + độ dài).

## Quy trình worker (`web/worker/video.js`, gọi từ worker chính theo `kind`)
1. fetch: YouTube → `yt-dlp` lấy thông tin (tiêu đề, độ dài, có phụ đề không). Có phụ đề người làm (không phải tự động)
   đúng ngôn ngữ nguồn → dùng luôn (định dạng json3/vtt), bỏ bước chép lời. Không thì tải âm thanh (`-f bestaudio`,
   ffmpeg chuyển m4a mono 64 kbit/s). Cần ghép video (giọng AI) thì tải thêm video ≤ 720p. File tải lên: ffmpeg tách âm thanh.
2. transcribe: chia âm thanh thành đoạn ~10 phút (cắt ở chỗ im lặng nếu dễ), gọi transcriptions song song có giới hạn,
   cộng lệch thời gian; cắt thành câu phụ đề từ `words` (kết thúc câu, hoặc ≤ 42 ký tự × 2 dòng / ≤ 7 giây; khoảng nghỉ > 0,8 s thì cắt).
3. translate: dịch theo lô ~40 câu đánh số, kèm vài câu trước làm ngữ cảnh, giữ đúng số câu (thiếu thì dịch lại câu thiếu);
   yêu cầu bản dịch gọn để đọc kịp trong khoảng thời gian của câu.
4. voice (giọng AI): TTS từng câu (gộp câu liền nhau ngắn), đo độ dài; dài hơn khe thời gian thì tăng tốc (atempo ≤ 1,35)
   hoặc lấn sang khoảng trống kế tiếp; dựng track thuyết minh bằng ffmpeg (adelay + amix), tiếng gốc hạ ~ -14 dB khi có lời
   thuyết minh (sidechaincompress hoặc volume theo khoảng).
5. mux (giọng AI): ghép mp4 = video gốc + âm thanh đã trộn + phụ đề mềm (mov_text). Lưu file tạm trong DATA_DIR, dọn sau 24 giờ.

## Tính tiền
Như tài liệu: báo giá trước (ước tính theo độ dài), giữ chỗ, trừ theo usage thật vào `ledger` (micro-USD, trong `tx()`),
nhân hệ số markup hiện có. Thành phần: chép lời (theo giây âm thanh, bỏ qua nếu dùng phụ đề sẵn có của YouTube) + token dịch
+ TTS (theo token/ký tự) khi chọn giọng AI. Giá các model lấy từ bảng `models`/settings (admin sửa được), không mã cứng.
Giới hạn: độ dài tối đa (setting `video_max_minutes`, mặc định 120), dung lượng tải lên (setting, mặc định 500 MB).

## Giao diện
- Mục mới "Video" trong menu (desktop + thanh dưới điện thoại): `/app/video` — form (ô link YouTube / chọn file, ngôn ngữ,
  giọng: Không / Trình duyệt / AI kèm giá), danh sách video đã dịch (phân trang như tài liệu).
- `/app/video/[id]`: tiến độ theo bước; xong thì trình phát:
  YouTube → IFrame Player API (nhúng chính thức, không tải video về trình duyệt); file → `<video>`.
  Phụ đề chạy theo `currentTime` (chọn: bản dịch / song ngữ / tắt; cỡ chữ), giọng trình duyệt đọc câu đúng thời điểm
  (speechSynthesis, tự tăng tốc khi câu dài hơn khe, hạ âm lượng video khi đang đọc: YouTube `setVolume`, video `volume`),
  giọng AI: phát track thuyết minh đồng bộ hoặc xem luôn mp4 đã ghép. Danh sách câu bên cạnh, bấm câu để tua tới.
  Nút tải .srt/.vtt (bản dịch / song ngữ), .docx, .m4a, .mp4.
- Trang công khai/landing nhắc tính năng mới; ghi rõ không hỗ trợ Netflix và dịch vụ có DRM.

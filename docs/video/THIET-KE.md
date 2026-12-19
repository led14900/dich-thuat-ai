# Thuyết minh video — thiết kế (12/2026)

## Thay đổi so với hợp đồng (phía máy chủ, 19/12/2026)
Chỉ là phần bổ sung/làm rõ, không đổi tên trường đã chốt:
- `GET /api/video?page=&size=` → `{ jobs, total, page, size, active, viewer_id }`; mỗi phần tử cùng dạng `job` của
  `GET /api/video/:id` (có `parts`, không có `cues`).
- `job` thêm: `ai_voice`, `used_captions` (dùng phụ đề sẵn của YouTube), `purged` (máy chủ đã xoá mọi kết quả),
  `parts_done`, `parts[].acked`; `source` của file thêm `hasVideo`. `error` của job `done` là cảnh báo (VD có phần lỗi).
  Trạng thái `out_of_credit` của bảng jobs trả ra là `failed` (kèm `error` giải thích); `cancelled` trả ra `canceled`.
- `cue.i` = `part × 10000 + thứ tự trong phần` (duy nhất trong job, các phần làm song song nên không đánh số liên tục);
  sắp theo `start` để hiển thị.
- `ready_until`: hết dãy phần liên tục đã xong; job đã kết thúc (`done`) thì bằng `duration_sec` (phần lỗi không có phụ đề).
- `files.audio`/`files.video`: luôn `false`. Máy chủ bộ nhớ có hạn nên **không nối và không giữ file trọn bộ**: ack phần
  nào xoá file phần đó ngay; trình duyệt lưu và cho tải từng phần. `parts[].audio/video` là `false` sau khi phần đã ack.
  Phần chưa ack tự xoá sau `video_result_ttl_hours` tính từ lúc phần đó xong (mặc định 2 giờ, 1–6), kể cả khi video còn chạy.
- `audio`/`media`: thêm `&download=1` để có tên file tải về. 404 = file phần không có/đã xoá, hoặc gọi không có
  `part`; 410 = máy chủ đã xoá mọi kết quả.
- `POST /api/video` trả thêm mã lỗi 413 (file quá lớn), 503 (máy chủ thiếu yt-dlp / model dịch chưa cấu hình).
  `sourceLang` nhận `auto`, mã ISO (`en`, `zh`, `zh-Hant`…) hoặc tên trong LANGUAGES; lưu dạng mã.
- `GET /api/video/estimate` nhận thêm `sourceLang` (để biết có phụ đề sẵn không); trả thêm `maxMinutes`, `isLive`.
- `POST /api/video/export`: `mode` nhận `translated` | `source` | `bilingual`.
- `POST /api/video/:id/cancel` trả `{ ok, status }` với `status` theo cùng cách đặt tên (`canceled`).

Tính năng mới của Dịch AI: dán link YouTube hoặc tải video/âm thanh lên → máy chủ chép lời có mốc thời gian
→ dịch từng câu → trả phụ đề bản dịch, giọng thuyết minh, và video đã ghép tiếng thuyết minh.
**Tính năng riêng, tách hẳn khỏi Dịch Cabin**: trang riêng `/app/video`, mục menu riêng, báo giá theo độ dài video và trừ tiền từng phần theo mức dùng thật,
luồng xử lý riêng (worker), không dùng relay/WebSocket Cabin. Dịch Cabin giữ nguyên cho dịch trực tiếp.
Khác Dịch Cabin (trực tiếp, có trễ): video có sẵn nên từng phần được xử lý trước khi phát, phụ đề và giọng khớp đúng thời gian.

Chủ sản phẩm đã chốt:
- Nguồn: link YouTube (ưu tiên lấy phụ đề sẵn có của video; không có thì tải âm thanh bằng yt-dlp) + tải file lên.
  Netflix/dịch vụ có DRM: KHÔNG hỗ trợ, không tìm cách vượt DRM (giao diện gợi ý dùng Dịch Cabin âm thanh tab).
- Giọng thuyết minh: người dùng chọn giọng trình duyệt (miễn phí, chỉ phát trên trang) hoặc giọng AI (Gemini TTS, trả credit).
- Kết quả: trình phát xem kèm phụ đề + bật/tắt thuyết minh; tải .srt/.vtt (bản dịch hoặc song ngữ); tải .docx chép lời
  có mốc thời gian; với giọng AI: tải file thuyết minh .m4a và, khi nguồn có hình (`source.hasVideo`), **video .mp4 đã ghép
  tiếng thuyết minh** (tiếng gốc hạ nhỏ, kèm phụ đề mềm). Nguồn chỉ có âm thanh thì không có .mp4.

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
dùng chung danh sách LANGUAGES), `voice`: `'none'|'browser'|'ai'|'vieneu'`, `aiVoice` (tên giọng, mặc định 'Kore'), các trường bổ sung ở mục
"Tách nhạc nền", "Giọng Việt - VieNeu", "Giọng riêng VieNeu" (`separate`, `vieneuVoice`, `voiceClip`, `cloneConsent`, …),
`requestId` (chống gửi lặp). Trả `{jobId, estimateMicro, durationSec}` hoặc `{error}` (400/402/429).

`GET /api/video/estimate?url=…` hoặc `?durationSec=…&voice=…` → `{durationSec, title?, hasCaptions?, estimateMicro}`.

`GET /api/video/:id` → `{ job: { id, status: 'queued'|'running'|'done'|'failed'|'canceled', stage: 'fetch'|'separate'|'transcribe'|
'translate'|'review'|'voice'|'mux'|'done', stage_progress: {done, total} | null, progress (0..1), source: {kind:'youtube', videoId, url, title} | {kind:'file', name, mime},
duration_sec, source_lang, target_lang, voice, cost_micro, estimate_micro, error, created_at, finished_at,
files: { audio: bool, video: bool } }, cues?: [{ i, start, end, text, translated }] }`
(cues của các phần đã xong, kể cả khi job còn chạy, xem `from_part` ở mục "Xử lý cuốn chiếu"; start/end tính bằng giây, số thực).

`POST /api/video/export` (body: cues, format=docx, mode, tiêu đề) → file .docx (không lưu). `POST /api/video/:id/ack` `{part: n}` → máy chủ xoá kết quả
phần n. `GET /api/video/:id/audio?part=n` → .m4a thuyết minh của phần (chỉ giọng AI). `GET /api/video/:id/media?part=n` →
.mp4 đã ghép của phần (chỉ giọng AI, nguồn có hình; có Range để tua). `POST /api/video/:id/cancel`, `DELETE /api/video/:id`. `GET /api/video?page=` → danh sách của người dùng.

### Lưu trữ: chỉ ở máy khách (yêu cầu bắt buộc của chủ sản phẩm)
Máy chủ KHÔNG lưu lâu dài video, âm thanh, phụ đề hay bản chép lời — giống tài liệu hiện nay:
- File tải lên / âm thanh tải từ YouTube / file trung gian chỉ nằm trong thư mục tạm của job trong lúc xử lý; xoá ngay khi
  xử lý xong (thành công hay lỗi), trừ các file kết quả chờ trình duyệt lấy.
- Kết quả (cues, .m4a thuyết minh, .mp4 đã ghép) chờ trình duyệt tải về. Trình duyệt lưu vào IndexedDB rồi gọi
  `POST /api/video/:id/ack` `{part: n}` sau khi đã lưu xong cues và mọi file của phần đó → máy chủ xoá ngay kết quả phần đó
  (job chỉ còn số liệu tính tiền, như tài liệu). Không ai lấy thì mỗi phần tự xoá sau `video_result_ttl_hours`
  (mặc định 2 giờ, xem "Thay đổi so với hợp đồng").
- Trình duyệt (`web/components/localVideos.js`, IndexedDB riêng theo tài khoản, như `localDocs.js`): lưu cues + thông tin
  nguồn; lưu Blob .m4a/.mp4 nếu có; với file người dùng tải lên và giọng trình duyệt: lưu luôn Blob video gốc (người dùng
  bật/tắt được) để xem lại không cần chọn lại file. Kiểm `navigator.storage.estimate()`; không đủ chỗ thì báo và cho tải
  file về máy thay vì lưu. Xin `navigator.storage.persist()`.
- Video YouTube xem bằng trình phát nhúng chính thức (không lưu video gốc); lưu cues + id video, cộng các file giọng AI
  (.m4a thuyết minh, `voice`/`bg`) nếu job có.
- .srt/.vtt/.docx dựng ở trình duyệt từ cues (docx: dùng lại cách JobView đang dựng Word, hoặc route export nhận cues gửi
  lên rồi trả file, không lưu).
- Trang xem `/app/video/[id]` đọc từ IndexedDB trước; máy chủ chỉ là nơi lấy kết quả lần đầu.

## Quy trình worker (`web/worker/video.js`, gọi từ worker chính theo `kind`)
1. fetch: YouTube → `yt-dlp` lấy thông tin (tiêu đề, độ dài, có phụ đề không). Có phụ đề người làm (không phải tự động)
   đúng ngôn ngữ nguồn → dùng luôn (định dạng json3/vtt), bỏ bước chép lời. Không thì tải âm thanh (`-f bestaudio`,
   ffmpeg chuyển m4a mono 64 kbit/s). Cần ghép video (giọng AI) thì tải thêm video ≤ 720p. File tải lên: ffmpeg tách âm thanh.
2. transcribe (trong từng phần, xem "Xử lý cuốn chiếu"): chia âm thanh thành đoạn ~10 phút (cắt ở chỗ im lặng nếu dễ), gọi transcriptions song song có giới hạn,
   cộng lệch thời gian; cắt thành câu phụ đề từ `words` (kết thúc câu, hoặc ≤ 42 ký tự × 2 dòng / ≤ 7 giây; khoảng nghỉ > 0,8 s thì cắt).
3. translate: dịch theo lô ~40 câu đánh số, kèm vài câu trước làm ngữ cảnh, giữ đúng số câu (thiếu thì dịch lại câu thiếu);
   yêu cầu bản dịch gọn để đọc kịp trong khoảng thời gian của câu.
4. voice (giọng AI): TTS từng câu (gộp câu liền nhau ngắn), đo độ dài; dài hơn khe thời gian thì tăng tốc (atempo ≤ 1,35)
   hoặc lấn sang khoảng trống kế tiếp; dựng track thuyết minh bằng ffmpeg (adelay + amix), tiếng gốc hạ ~ -14 dB khi có lời
   thuyết minh (sidechaincompress hoặc volume theo khoảng).
5. mux (giọng AI): ghép mp4 = video gốc + âm thanh đã trộn + phụ đề mềm (mov_text). Lưu file tạm trong thư mục job; xoá khi trình duyệt ack hoặc quá hạn.

## Xử lý cuốn chiếu theo đoạn (chủ sản phẩm yêu cầu, áp dụng cho cả máy chủ và giao diện)
Video/âm thanh dài được chia thành **phần** dài `video_part_seconds` (mặc định 300 giây = 5 phút; cắt ở chỗ im lặng gần nhất
trong ±20 giây nếu dễ). Mỗi phần đi trọn quy trình (chép lời → dịch → giọng AI → ghép) rồi mới tới phần sau (có thể chạy
song song tối đa 2 phần, nhưng phần nhỏ hơn luôn ưu tiên), để người dùng **xem được ngay khi phần 1 xong** trong lúc máy
chủ làm tiếp các phần sau.
- `GET /api/video/:id` thêm: `job.part_seconds`, `job.parts: [{n, start, end, status:'pending'|'running'|'done'|'failed',
  audio: bool, video: bool}]` (n bắt đầu từ 0), `job.ready_until` (giây: hết phần liên tục cuối cùng đã xong),
  và nhận `?from_part=k`: chỉ trả `cues` của các phần đã xong có n ≥ k. Mỗi cue có thêm `part`.
- `GET /api/video/:id/audio?part=n`, `GET /api/video/:id/media?part=n`: file của từng phần (mốc thời gian trong file
  bắt đầu từ 0 của phần đó; trình duyệt cộng `start`). (Đã bỏ file trọn bộ: xem "Thay đổi so với hợp đồng".)
- `POST /api/video/:id/ack` body `{part: n}`: trình duyệt đã lưu phần n → máy chủ xoá kết quả phần đó; `{all: true}`:
  xoá tất cả (body rỗng `{}` bị từ chối). Tính tiền theo từng phần khi phần xong (dòng ledger cho mỗi phần), huỷ giữa chừng thì chỉ trả các phần đã xong.
- Lỗi một phần: thử lại phần đó 2 lần; vẫn lỗi thì phần đó `failed`, các phần khác vẫn làm, job kết thúc `done` kèm cảnh báo.
- Trình phát: phát được tới `ready_until`; tua/chạy quá thì hiện "Đang xử lý đoạn tiếp theo… (còn ~x phút)" và tạm dừng
  (video file) hoặc tiếp tục phát YouTube nhưng không có phụ đề cho tới khi phần đó xong. Giọng AI:
  phát nối tiếp các file phần (`<video>` đổi src khi hết phần, hoặc âm thanh m4a theo phần đồng bộ với YouTube).
  Trình duyệt hỏi máy chủ định kỳ, tải mỗi phần mới xong về IndexedDB rồi ack phần đó.

## Tính tiền
Như tài liệu: báo giá trước (ước tính theo độ dài), giữ chỗ, trừ theo usage thật vào `ledger` (micro-USD, trong `tx()`),
nhân hệ số markup hiện có. Thành phần: chép lời (theo giây âm thanh, bỏ qua nếu dùng phụ đề sẵn có của YouTube) + token dịch
+ TTS (theo token/ký tự) khi chọn giọng AI. Giá các model lấy từ bảng `models`/settings (admin sửa được), không mã cứng.
Giới hạn: độ dài tối đa (setting `video_max_minutes`, mặc định 120), dung lượng tải lên (setting, mặc định 500 MB).

## Giao diện
- Mục mới "Thuyết minh" trong menu (desktop + thanh dưới điện thoại): `/app/video` — form (ô link YouTube / chọn file, ngôn ngữ,
  giọng: Không / Trình duyệt / AI kèm giá), danh sách video đã dịch (phân trang như tài liệu).
- `/app/video/[id]`: tiến độ theo bước; xong thì trình phát:
  YouTube → IFrame Player API (nhúng chính thức, không tải video về trình duyệt); file → `<video>`.
  Phụ đề chạy theo `currentTime` (chọn: bản dịch / song ngữ / tắt; cỡ chữ), giọng trình duyệt đọc câu đúng thời điểm
  (speechSynthesis, tự tăng tốc khi câu dài hơn khe, hạ âm lượng video khi đang đọc: YouTube `setVolume`, video `volume`),
  giọng AI: phát track thuyết minh đồng bộ hoặc xem luôn mp4 đã ghép. Danh sách câu bên cạnh, bấm câu để tua tới.
  Nút tải .srt/.vtt (bản dịch / song ngữ), .docx, .m4a, .mp4.
- Trang công khai/landing nhắc tính năng mới; ghi rõ không hỗ trợ Netflix và dịch vụ có DRM.

## Tách nhạc nền (bổ sung)

- Tuỳ chọn `separate` khi tạo job giọng AI (form: ô "Tách nhạc nền", chỉ hiện khi admin bật `video_separation` và máy chủ có
  lệnh `demucs`). Mỗi phần: cắt âm thanh phần → Demucs `--two-stems=vocals` → `vocals.wav` dùng để chép lời,
  `no_vocals.wav` thay tiếng gốc khi trộn (hạ nhẹ 0,6 lúc đang đọc thay vì 0,2). File tách để trong thư mục tạm của phần,
  dùng lại khi thử lại, xoá khi phần xong. Chạy bằng CPU, không tính tiền. `job.separate` trong API; stage mới `separate`.

## Chỉnh âm lượng nhạc nền / giọng thuyết minh (bổ sung)

- Job giọng AI: mỗi phần có thêm `p<n>.voice.m4a` (chỉ giọng thuyết minh, mono 64k) và `p<n>.bg.m4a` (nhạc nền đã tách,
  hoặc tiếng gốc khi không tách; đã hạ sẵn lúc đang đọc, stereo 96k). Cột `video_parts.has_stems`; API phần có `voice`, `bg`;
  tải qua `GET /api/video/:id/audio?part=n&track=voice|bg`. Ack xoá cả hai như các file khác.
- Trình duyệt lưu `voice`, `bg` vào IndexedDB (kind mới, không đổi cấu trúc store) và tự trộn: thẻ video/YouTube tắt tiếng,
  hai thẻ audio đồng bộ theo thời gian hình. Hai thanh kéo "Nhạc nền"/"Tiếng gốc" và "Thuyết minh", nhớ trong localStorage
  `dichai-video-mix`. iPhone không cho đặt volume thẻ audio: lần đầu kéo thì chuyển sang Web Audio (GainNode).
- Bản ghi cũ không có hai track: phát như trước (bản đã trộn), không hiện thanh kéo.

## Giọng Việt - VieNeu (bổ sung)

- Form gửi `voice=vieneu` + `vieneuVoice` (chỉ khi dịch sang tiếng Việt và `vieneuAvailable()`: setting `video_vieneu` ≠ 0 và có
  `VIENEU_URL`). Máy chủ lưu `voice='ai'`, `tts_engine='vieneu'`, `ai_voice` = tên giọng VieNeu; mọi luồng ghép, tách nhạc,
  hai track âm lượng dùng chung với Giọng AI. Tiền giọng tính như Giọng AI (Gemini TTS: token chữ vào, token âm thanh theo giây ra), cộng lượt phiên âm.
- Worker: câu có từ không phải âm tiết tiếng Việt (`needsRespell`) được model dịch liệt kê "từ => cách đọc" (`readingsPrompt`,
  `suggestReadings`); từ trong Từ điển cách đọc của người dùng (`video_jobs.lexicon_json`, gửi kèm job, xoá khi job xong) thắng gợi ý.
  Job bật `review_readings` và có từ mới: phần dừng ở bước `review`, ghi `video_parts.readings_json`/`review_until`; trang video hiện
  bảng sửa, gửi `POST /api/video/:id/readings` (`readings_ok=1`). Quá 5 phút thì đọc theo gợi ý. `applyReadings` thay nguyên từ
  vào `g.say`; phụ đề giữ chữ gốc. Gọi `POST {VIENEU_URL}/audio/speech` (pcm 24 kHz) lần lượt từng nhóm.
- Clone giọng (`POST /v1/voices` của VieNeu): chỉ từ đoạn ghi âm người dùng tự ghi/tải lên kèm xác nhận đồng ý,
  không lấy giọng người nói trong video.

## Giọng riêng VieNeu (clone) và tiến độ đọc giọng (bổ sung)

- Form: "Giọng của tôi" trong ô Giọng đọc VieNeu (admin `video_vieneu_clone`). Người dùng ghi âm 8 giây hoặc chọn file;
  trình duyệt cắt còn ≤ 8 giây, WAV mono 24 kHz, gửi kèm `voiceClip` + `cloneConsent=true` (bắt buộc xác nhận đoạn ghi âm là giọng
  của chính người dùng). Máy chủ kiểm tra ≥ 3 giây, lưu `data/jobs/<id>/voice-ref.wav`, worker xoá khi job kết thúc.
- Worker tạo giọng trên VieNeu (`POST /v1/voices`, tên `dichai-<job>-<ngẫu nhiên>`) ở mỗi phần còn câu chưa có sẵn
  trong bộ nhớ đệm, rồi đọc bằng giọng đó.
  VieNeu giữ giọng clone trong bộ nhớ tới khi khởi động lại (API không có lệnh xoá).
- Tiến độ: `video_parts.stage_done/stage_total` (số câu đã đọc / tổng) khi đọc giọng; API trả `job.stage_progress`,
  `job.progress` tính phần đang chạy theo bước và số câu. Trang video hiện "câu 12/40 (30%)" và "Tổng n%".

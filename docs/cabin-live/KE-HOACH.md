# Kế hoạch: Dịch Cabin trực tiếp trên web (Dịch AI)

> **Tài liệu lịch sử, đã cũ** (giai đoạn 1, 18/12/2026). Không làm theo tài liệu này. Thiết kế hiện tại: xem code `web/server/cabin/` và `web/DEPLOY.md` (mục Dịch Cabin). Model `*-live-translate` đã bỏ; âm thanh tab mặc định chạy phụ đề (chép lời + dịch chữ); quy tắc "không sửa `protocol.js`" chỉ áp dụng lúc hai agent làm song song.

Cập nhật: 18/12/2026 · Nhánh gốc: `claude/vigilant-sagan-0nxcu6`

## 1. Mục tiêu giai đoạn 1

Trang `/app/cabin` trên dich.airender.vn (khu vực đã đăng nhập, cạnh Dịch / Bản dịch / Credit). Người dùng đã đăng nhập thì:

1. chọn nguồn âm thanh: **micro**, hoặc **âm thanh một tab Chrome** (Zoom/Meet/YouTube trên máy tính);
2. chọn ngôn ngữ đích và giọng đọc;
3. bấm Bắt đầu. Màn hình hiện song song **câu gốc** và **câu đã dịch** theo thời gian thực; bật/tắt nghe giọng đọc bản dịch;
4. trừ credit theo phút, hiện số phút còn lại, tự dừng khi hết tiền;
5. xem lại, tải `.md` / `.txt`, xoá các phiên cũ. Bản ghi lưu trong trình duyệt (IndexedDB), máy chủ không lưu lời nói.

Quản trị có tab **Cabin**: bật/tắt, giá, giới hạn, phiên đang chạy (dừng được), lịch sử phiên.

**Ngoài phạm vi giai đoạn 1:** chế độ Sự kiện (khán giả quét QR), bảng thuật ngữ từ tài liệu, biên bản, xuất DOCX, nối app Android. Xem mục 9.

## 2. Tài liệu nhà cung cấp

`docs/cabin-live/proxyai-live-api.md` (đọc hết trước khi code). Những điểm phải theo:

- WebSocket `wss://par.airender.vn/v1/live`, header `Authorization: Bearer <AI_API_KEY>`.
- Model `google/gemini-4-live-translate`. Setup bắt buộc có `translation.target_language_code`. Model dịch **không nhận** `language_code`, `tools`, `thinking_level`, `media_resolution`, `context_window_compression`, `google_search`; gửi các trường này thì phiên bị đóng với mã 1007.
- Nhận `input_transcription` (câu gốc), `output_transcription` (câu dịch), `media` (PCM 24 kHz).
- Tính tiền theo phút, từ `setup_complete` tới lúc đóng. Giá: `GET /v1/live/models`, trường `usd_per_minute`. Mỗi phiên tối đa 60 phút.
- Khoảng 10–15 phút Google gửi `go_away`. Phải bật `session_resumption` và nối lại bằng `session_token` cuối cùng, sau khi **đã đóng hẳn** kết nối cũ (nếu không sẽ gặp lỗi `session_in_use`).

## 3. Kiến trúc

```
Trình duyệt ──wss (cookie next-auth)──▶ web container: server.js (Next + ws)
   /app/cabin                              └─ /api/cabin/ws ─▶ relay ─wss + Bearer key─▶ par.airender.vn/v1/live
```

- **Khoá AI chỉ nằm trên máy chủ.** Trình duyệt không bao giờ thấy `AI_API_KEY`. Không dùng `?key=` phía client.
- `next start` không nhận WebSocket upgrade, nên thêm **custom server** `web/server.js`: `http.createServer` + `next({ dev })`.
  - `upgrade` đúng `CABIN_WS_PATH` thì giao cho relay;
  - upgrade khác: dev thì giao cho `app.getUpgradeHandler()` (HMR), production thì huỷ socket.
- Cổng, Cloudflare Tunnel và `web/.env` **giữ nguyên**: cùng cổng 3000 trong container, 3100 ngoài máy. Tunnel tự hỗ trợ WebSocket.
- Relay gửi ping 25 giây/lần cho cả hai phía, vì Cloudflare cắt kết nối im lặng quá 100 giây.
- Relay **tự dựng khung setup** từ lựa chọn của client. Không bao giờ chuyển tiếp setup, model hay trường lạ từ client.

## 4. Giao thức trình duyệt ⇄ relay

Hằng số nằm trong `web/server/cabin/protocol.js` (đã có sẵn, **không agent nào sửa**).

1. Client mở `new WebSocket(wss://<host>/api/cabin/ws)`. Relay kiểm tra:
   - header `Origin` khớp origin của `NEXTAUTH_URL` (dev: thêm `http://localhost:3100`);
   - cookie qua `getToken` của `next-auth/jwt` (`secret: NEXTAUTH_SECRET`);
   - user tồn tại, không bị khoá.
   Sai thì gửi `error unauthorized` rồi đóng 1008.
2. Trong 10 giây client gửi `start`:
   `{type:"start", v:1, mode:"translate", source:"mic"|"tab", target_lang:"en", voice?:"Puck", echo?:false}`
   (giai đoạn 1 chưa có `glossary`; nếu client gửi thì relay bỏ qua).
3. Relay kiểm tra (mục 5), mở phiên ProxyAI, chờ `setup_complete`, trừ phút đầu, rồi gửi `ready`.
4. Client gửi `audio` mỗi 80 ms (base64 PCM16 16 kHz mono). Relay chuyển thành `{type:"audio", mime_type:"audio/pcm;rate=16000", data}`. Trong lúc đang nối lại (tối đa 5 giây âm thanh) relay giữ audio vào bộ đệm, quá thì bỏ khung cũ nhất.
5. Relay đổi khung nhận từ ProxyAI:

   | Khung từ ProxyAI | Khung gửi cho client |
   | --- | --- |
   | `input_transcription` | `source` |
   | `output_transcription` | `translated` |
   | `media` | `audio` |
   | `interrupted` | `interrupted` |
   | `go_away`, `1011` | `reconnecting` rồi `resumed` |

   **Chuẩn hoá seg / text / final** (xem chú thích trong protocol.js): text luôn là **toàn bộ** chữ của đoạn. ProxyAI trả cộng dồn hay từng mẩu thì xác định ở Giai đoạn 0; relay gom lại cho đúng quy ước.
6. Kết thúc: client gửi `stop`, hoặc đóng tab, hết tiền, quá giờ, không có audio 120 giây, hay quản trị dừng phiên. Relay gửi `{"type":"close"}` lên ProxyAI, tính tiền chốt, gửi `ended`, rồi đóng 1000.

## 5. Tính tiền và giới hạn

1 credit = 1 USD chi phí AI (giống phần dịch tài liệu).

**Giá mỗi phút:**
```
credit_micro_per_min = round(usd_per_minute(model) × cabin_markup × 1e6)
```
- `usd_per_minute` lấy từ `GET /v1/live/models`, cache 10 phút.
- Gọi lỗi thì dùng giá cache gần nhất. Chưa từng có giá thì **từ chối mở phiên** (`upstream`). Không bao giờ chạy khi chưa biết giá.

**Thu theo từng phút, trả trước:**
- Ngay khi nhận `setup_complete`: trừ phút 1. Đầu mỗi phút tiếp theo: trừ phút đó.
- Ghi sổ: `kind='cabin'`, `ref='cabin:<session_id>:<n>'`, trong `tx()` bằng `_applyLedger`. Ref là duy nhất nên không bao giờ trừ hai lần.
- Không đủ tiền cho phút kế tiếp: gửi `low_balance` trước 60 giây, rồi kết thúc với `insufficient_credit` đúng lúc hết phút đã trả.
- **Kết thúc:** hoàn phần giây chưa dùng của phút cuối (`kind='refund'`, `ref='cabin:<id>:refund'`), làm tròn lên theo **khối 10 giây**. Ví dụ dùng 61 giây thì tính 70 giây.
- Máy chủ khởi động lại giữa phiên: phút đã trả không hoàn (chấp nhận được). Lúc khởi động, đóng các phiên còn `ended_at IS NULL` với `end_reason='disconnect'`.

**Settings mới** (thêm vào `DEFAULT_SETTINGS`, sửa ở tab quản trị):

| Khoá | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `cabin_enabled` | `1` | Bật/tắt tính năng |
| `cabin_model` | `google/gemini-4-live-translate` | Model dịch |
| `cabin_markup` | `1` | Hệ số giá so với ProxyAI |
| `cabin_max_minutes` | `60` | Phiên dài tối đa |
| `cabin_max_sessions` | `3` | Số phiên chạy cùng lúc toàn hệ thống (máy nhà có băng thông hạn chế) |
| `cabin_max_sessions_per_user` | `1` | Số phiên mỗi user |
| `cabin_idle_seconds` | `120` | Không có audio quá lâu thì đóng |

**Bảng mới** `cabin_sessions` (chỉ siêu dữ liệu, **không lưu lời nói**):
`id TEXT PK, user_id, mode, source, model, target_lang, started_at, ended_at, seconds, charged_micro, credit_micro_per_min, end_reason`.

Đọc `migrate()` trong `web/server/db.js` và thêm theo đúng kiểu đang dùng.

## 6. Giai đoạn 0: dò API thật (agent A làm trước, khoảng 30 phút)

Cần khoá AI mới trong `web/.env` (chạy lại `setup-env.ps1` trên Airender). Không ghi khoá vào file nào khác, không in ra log.

Viết `web/scripts/probe-live.js` (Node + `ws`, đọc `AI_BASE_URL` / `AI_API_KEY` từ `.env` qua `server/env.js`):

1. `GET /v1/live/models`: in id, kind, `usd_per_minute`, options (giọng đọc, mã ngôn ngữ).
2. Mở phiên translate đích `en`, gửi khoảng 10 giây PCM16 16 kHz đọc từ một file wav tiếng Việt. Tạo file bằng `ffmpeg` hoặc lấy từ `gemini-3.8-flash-tts` qua ProxyAI, đổi sang 16 kHz. Ghi mọi khung nhận về (cắt bớt `data`) vào `docs/cabin-live/probe-log.txt`.
3. Trả lời các câu hỏi mở rồi ghi vào mục 10:
   - (a) transcription trả cộng dồn hay từng mẩu, `finished` xuất hiện khi nào;
   - (b) mã ngôn ngữ tiếng Trung đúng là gì;
   - (c) danh sách giọng;
   - (d) giá mỗi phút thật;
   - (e) phiên có nhận khung `media_end` không.

Có kết quả thì commit ngay và báo agent B. Nếu `protocol.js` cần đổi, **ghi đề xuất vào mục 10**, không tự sửa.

## 7. Chia việc: chạy song song, không đụng file của nhau

Mỗi agent làm trên nhánh riêng tách từ `claude/vigilant-sagan-0nxcu6` (sau commit kế hoạch này):
- **A**: `cabin-backend`
- **B**: `cabin-frontend`

Chỉ sửa các file trong danh sách của mình. Cần đổi file của bên kia thì ghi vào mục 10.

`ws` đã được thêm sẵn vào `web/package.json` và lock. Không agent nào sửa `package.json`. Cần thêm gói thì ghi mục 10.

### Agent A: máy chủ (Codex · GPT-6.3 Astra, ultra)

**Được sửa / tạo:**
- `web/server.js` (mới: custom server)
- `web/server/cabin/relay.js`, `billing.js`, `live-models.js`, `sessions.js` (mới; tách nhỏ tuỳ ý trong `web/server/cabin/`, **trừ protocol.js**)
- `web/server/db.js`: chỉ thêm settings mặc định, bảng, migration
- `web/server/billing.js`: chỉ thêm hàm nếu cần, không đổi hành vi cũ
- `web/app/api/cabin/config/route.js`: GET cho user
  ```
  {enabled, languages: CABIN_LANGUAGES, voices, credit_micro_per_min, balance_micro, max_minutes}
  ```
- `web/app/api/cabin/sessions/route.js`: GET lịch sử phiên của chính user, có phân trang (dùng `server/paging.js`)
- `web/app/api/admin/cabin/route.js`:
  ```
  GET → {settings, models (từ /v1/live/models), active[], recent(page)}
  PUT → lưu settings
  ```
- `web/app/api/admin/cabin/sessions/[id]/route.js`: DELETE để dừng phiên đang chạy
- `Dockerfile`: chỉ đổi `CMD` sang `node server.js`
- `web/package.json`: chỉ đổi `scripts.start` / `scripts.dev` sang `node server.js` (dev: `--dev`). **Không** thêm dependency.
- `web/scripts/probe-live.js`, `web/test/cabin.test.js`, `web/test/mock-live-upstream.js`
- `web/DEPLOY.md`: mục Cabin

**Yêu cầu:**
- CommonJS, giống `web/server/*`.
- Relay chạy trong cùng process Next, giữ phiên trong `Map`. Mọi lỗi của một phiên **không được làm sập process**: try/catch quanh mọi handler, `ws.on('error')` ở cả hai phía.
- Giới hạn khung client (`CABIN_MAX_AUDIO_FRAME_B64`, chỉ nhận các `C2S`) và `maxPayload` của `ws`. Mỗi kết nối tối đa 50 khung/giây, quá thì đóng `invalid`.
- Kiểm tra đầu vào: `target_lang` thuộc `CABIN_LANGUAGES`, `voice` thuộc danh sách lấy từ `/v1/live/models` (không có thì bỏ trường), `source` thuộc `CABIN_SOURCES`, `v` bằng `CABIN_PROTOCOL_VERSION`.
- Bật `session_resumption: true`. Khi nhận `go_away` hoặc đóng 1011: gửi `reconnecting`, đóng hẳn kết nối cũ, mở kết nối mới với `session_token` cuối, gửi `resumed`. Thử tối đa 3 lần, lùi dần 1, 2, 4 giây, rồi kết thúc `upstream`. Tiền vẫn tính liên tục theo đồng hồ của relay.
- Không log nội dung lời nói hay audio; chỉ log id phiên, user id, số giây, mã lỗi.
- `server.js`:
  - gọi `loadEnv()` như worker;
  - tắt gọn khi nhận SIGTERM: ngừng nhận phiên mới, kết thúc các phiên với reason `disconnect`, hoàn tiền, rồi mới thoát; giới hạn 10 giây.
- **Test** (`node --test`, chạy chung `npm test`) dùng `mock-live-upstream.js`: một ws server giả ProxyAI, cho relay trỏ tới qua biến `CABIN_UPSTREAM_URL`. Phải có các ca:
  - đủ và không đủ tiền khi bắt đầu;
  - trừ đúng mỗi phút và hoàn phần dư (dùng đồng hồ giả, đừng chờ thật);
  - hết tiền giữa phiên;
  - `go_away` rồi nối lại;
  - client gửi khung lạ hoặc quá lớn;
  - origin sai, chưa đăng nhập;
  - vượt số phiên đồng thời;
  - SIGTERM hoàn tiền.

**Xong khi:**
- `npm test` đạt hết (63 test cũ cùng test mới) và `npm run build` đạt;
- `node server.js` chạy được trang cũ như trước;
- probe với khoá thật chạy được (nếu có khoá).

### Agent B: giao diện (Antigravity CLI · Gemini 4 Neon, xhigh)

**Được sửa / tạo:**
- `web/app/app/cabin/page.js`: server component, kiểm tra đăng nhập giống `web/app/app/page.js`; chưa đăng nhập thì chuyển `/login?callbackUrl=/app/cabin`
- `web/components/cabin/*`: `CabinClient.js`, `useCabinSocket.js`, `audioCapture.js`, `audioPlayer.js`, `cabinStore.js` (IndexedDB), `TranscriptView.js`, `SubtitleFullscreen.js`, `CabinHistory.js`
- `web/public/cabin/pcm-capture-worklet.js`: AudioWorklet
- `web/app/admin/CabinTab.js` và **chỉ thêm tab** vào `web/app/admin/AdminPanel.js`
- `web/components/HeaderNavLinks.js`, `web/components/MobileNavLinks.js`: thêm mục "Cabin" → `/app/cabin`
- `web/app/dich-cabin/page.js` (trang giới thiệu công khai): thêm nút "Dùng ngay trên web" → `/app/cabin`
- `web/scripts/mock-cabin-ws.js`: ws server giả relay (nói theo đúng mục 4, phát chữ và tiếng giả), để làm giao diện khi chưa có phần A

**Yêu cầu giao diện:** đúng phong cách hiện tại (navy + teal, Tailwind v4, Be Vietnam Pro, các class đã có trong `globals.css`), dùng xưng "bạn", tiếng Việt có dấu.

**Màn hình chính:**
- Thanh điều khiển: nguồn (Micro / Âm thanh tab), ngôn ngữ đích, giọng đọc, công tắc "Nghe bản dịch", nút Bắt đầu/Dừng.
- Đồng hồ phiên, giá mỗi phút, số dư, số phút còn lại.
- Hai cột câu gốc / câu dịch (trên điện thoại xếp chồng hoặc chuyển qua lại bằng tab). Chữ đoạn chưa chốt (`final:false`) màu nhạt.
- Tự cuộn xuống; người dùng cuộn lên thì dừng tự cuộn và hiện nút "Về cuối".

**Âm thanh vào:**
- AudioWorklet đổi mẫu về 16 kHz, khung 80 ms, Int16. Đổi sang base64 theo từng khối (không dùng `String.fromCharCode(...bigArray)`).
- Micro: `getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}})`.
- Âm thanh tab: `getDisplayMedia({video:true, audio:true})`, dừng track video ngay. Không có track audio thì báo "Hãy tick Chia sẻ âm thanh tab". Chỉ hiện lựa chọn này khi trình duyệt hỗ trợ và không phải điện thoại.
- Đang dùng micro mà bật "Nghe bản dịch": nhắc đeo tai nghe để tránh dội tiếng.

**Âm thanh ra:**
- `AudioContext` 24 kHz tạo **trong lúc bấm nút** rồi `resume()` (yêu cầu của iOS/Safari).
- Phát nối tiếp theo thứ tự nhận; nhận `interrupted` thì xoá hàng đợi.
- Tắt "Nghe bản dịch" thì bỏ qua audio, nhưng vẫn hiện chữ.

**Trạng thái và lỗi:**
- Hiện rõ các trạng thái: đang kết nối, đang nối lại, hết tiền (kèm nút Nạp credit → `/app/billing`), lỗi.
- Tab đóng hay mất mạng: tự dừng micro.
- Trong lúc chạy: Wake Lock (nếu có) và cảnh báo `beforeunload`.

**Phụ đề toàn màn hình:** chữ dịch cỡ lớn nền tối, để chiếu lên màn hình hội trường. Có Picture-in-Picture nếu trình duyệt hỗ trợ (tuỳ chọn).

**Lịch sử (IndexedDB):**
- **DB riêng** `dichai-cabin-u<userId>`; **không** đổi DB của `localDocs.js`.
- Mỗi phiên lưu: ngày, ngôn ngữ, thời lượng, tiền, các cặp câu.
- Danh sách phân trang (dùng `components/Pager.js`), xoá từng phiên hoặc xoá hết, tải `.md` (bảng hai cột) và `.txt`.

**Tab quản trị Cabin** (gọi API của A, mục 7A):
- Form settings.
- Bảng model Live và giá thật.
- Phiên đang chạy, có nút Dừng.
- Lịch sử phân trang.
- Bố cục giống các tab quản trị khác (`ui.js`).

**Hiệu năng di động:** không animation lặp trên trang cabin; phải tôn trọng media query giảm animation đã có.

**Xong khi:**
- `npm run build` đạt.
- Với `mock-cabin-ws.js`, chạy được cả luồng (bắt đầu, chữ chạy, nghe tiếng, nối lại, hết tiền, dừng, lưu lịch sử, tải md) trên desktop và trên viewport điện thoại (Playwright, không lỗi console).
- Client đọc URL WebSocket từ `NEXT_PUBLIC_CABIN_WS_URL` nếu có (chỉ để trỏ tới mock khi dev), mặc định là `CABIN_WS_PATH` cùng origin.

## 8. Giai đoạn rà soát (Opus)

1. Gộp `cabin-backend` và `cabin-frontend` vào `claude/vigilant-sagan-0nxcu6`, giải xung đột.
2. Đối chiếu từng mục "Yêu cầu" và "Xong khi" ở trên. Đọc code thật, không tin báo cáo.
3. Kiểm tra bảo mật:
   - khoá AI không lọt ra client, bundle hay log;
   - auth và Origin của WebSocket;
   - giới hạn khung và tốc độ;
   - không chuyển tiếp setup của client.
4. Kiểm tra tiền:
   - không trừ hai lần;
   - không chạy quá phần đã trả;
   - hoàn đúng phần dư;
   - SIGTERM;
   - phiên treo khi khởi động lại.
5. Chạy `npm test`, `npm run build`, rồi chạy thật `node server.js` với mock upstream và với ProxyAI thật (nếu có khoá): micro giả bằng file wav, Playwright cả desktop và điện thoại.
6. Sửa lỗi, viết báo cáo ngắn `docs/cabin-live/bao-cao-ra-soat.md`, rồi push.
7. Cập nhật lệnh deploy cho Airender (`git pull; docker compose up -d --build`).

## 9. Các giai đoạn sau (chưa làm)

- **Giai đoạn 2:**
  - Bảng thuật ngữ: dán chữ hoặc chọn tài liệu đã dịch → đưa vào `system_instruction`.
  - Biên bản cuộc họp từ bản ghi (model chat, tính theo token).
  - Xuất DOCX song ngữ bằng `lib/`.
  - Chế độ chỉ phụ đề: model chép lời rẻ hơn, kèm dịch chữ bằng model flash.
- **Giai đoạn 3:**
  - Chế độ Sự kiện: 1 người nói, khán giả quét QR chọn ngôn ngữ (chép lời 1 luồng, dịch chữ ra nhiều ngôn ngữ).
  - App Android Dịch Cabin gọi qua relay này bằng tài khoản Google, dùng chung credit, bỏ khoá AI khỏi APK.

## 10. Câu hỏi mở / đề xuất đổi hợp đồng

_(Agent ghi vào đây, kèm tên agent và ngày. Opus quyết định.)_

- **Kết quả Giai đoạn 0, phần 1 (Opus, 18/12/2026):** `GET /v1/live/models` với khoá thật.
  - `google/gemini-4-live-translate`:
    - kind `translate`, STABLE, **$0.0368/phút**;
    - 70 giọng (trong `options.voices`);
    - 78 mã ngôn ngữ (trong `options.languages`). Tiếng Trung là `zh-Hans` / `zh-Hant`, tiếng Bồ Đào Nha là `pt-BR` / `pt-PT`. Đã sửa `protocol.js` theo.
  - `google/gemini-3.5-live-translate-preview`: $0.0368/phút, UNSTABLE, không có giọng.
  - `google/gemini-transcribe-live-1`: $0.0065/phút (dùng cho giai đoạn 2, chế độ phụ đề).
  - Hội thoại (`gemini-live-1`…): $0.0225/phút.
  - Còn phải dò bằng phiên thật: các câu (a) cộng dồn hay từng mẩu, và (e) `media_end`.

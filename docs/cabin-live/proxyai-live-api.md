# Tích hợp Live (giọng nói thời gian thực) và chép lời

Gửi giọng nói qua WebSocket và nhận lại giọng nói hoặc chữ gần như tức thì: hội thoại, phiên dịch trực tiếp, chép lời trực tiếp. Có sẵn file ghi âm thì gửi file để chép lời.

**Base URL:** `https://par.airender.vn/v1`  
Cập nhật: 18/12/2026

> **Mới:** `gemini-live-1` và `gemini-live-duplex-1` (song công: vừa nghe vừa nói, như gọi điện). Hai model chỉ trả lời bằng giọng nói và nhận `thinking_level`; `gemini-live-duplex-1` chỉ nhận giọng nói (micro), không nhận chữ gõ. Danh sách model khóa đang dùng được: `GET /v1/live/models`.

## Mục lục
- [Bắt đầu](#bắt-đầu)
- [Model Live (giọng nói thời gian thực)](#model-live-giọng-nói-thời-gian-thực)
- [Lỗi cấu hình Live thường gặp](#lỗi-cấu-hình-live-thường-gặp)
- [Chép lời file ghi âm](#chép-lời-file-ghi-âm)
- [Mã lỗi chung](#mã-lỗi-chung)

## Bắt đầu

Base URL

`https://par.airender.vn/v1`
1. Dùng khóa API bạn được cấp, dạng `par_…`. Giữ khóa như mật khẩu; trong các ví dụ dưới, thay `par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` bằng khóa của bạn.
2. Dùng bất kỳ thư viện tương thích OpenAI nào: đặt `base_url` là Base URL ở trên và `api_key` là khóa của bạn.
3. Tên model luôn có tiền tố: `codex/…` (GPT của OpenAI) hoặc `google/…` (Gemini của Google). Danh sách model khóa được dùng: `GET /v1/models`.
4. Gọi thẳng từ trình duyệt được (CORS mở cho mọi trang web, chỉ cần header `Authorization`). Khóa nằm trong mã trang thì ai cũng xem được: dùng khóa có hạn mức thấp, hoặc gọi qua máy chủ của bạn.


## Model Live (giọng nói thời gian thực)

_WebSocket /v1/live: hội thoại giọng nói, dịch trực tiếp, chép lời; tính tiền theo phút_

Model Live chạy theo phiên WebSocket hai chiều: gửi giọng nói (micro), chữ, ảnh camera; nhận lại giọng nói và chữ gần như tức thì. Dùng để làm trợ lý giọng nói, phiên dịch trực tiếp, chép lời cuộc họp. Đã có sẵn file ghi âm thì dùng mục Chép lời file ghi âm (POST /v1/audio/transcriptions).

| Kết nối | Địa chỉ |
| --- | --- |
| WebSocket của ProxyAI (khuyên dùng) | `wss://par.airender.vn/v1/live` |
| Gemini Live API (SDK của Google) | `wss://par.airender.vn/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent` |
| Model Live khóa được dùng + giá mỗi phút | `GET https://par.airender.vn/v1/live/models` |

Khóa: header `Authorization: Bearer par_…` (hoặc `x-goog-api-key`); trình duyệt không đặt được header nên dùng `?key=par_…` trên địa chỉ WebSocket.

> **Tính tiền theo phút**
>
> Phiên Live tính theo thời gian mở phiên (từ setup_complete đến khi đóng), không theo token. Giá mỗi phút xem ở GET /v1/live/models (trường usd_per_minute). Khóa phải còn ít nhất 1 phút ngân sách để mở phiên; hết ngân sách giữa chừng thì phiên đóng với mã 1008. Mỗi phiên dài tối đa 60 phút: đóng phiên khi không dùng.

### Các model Live

| Model | Loại | Vào | Ra | Cấu hình riêng |
| --- | --- | --- | --- | --- |
| `gemini-3.8-live, gemini-3.8-live-extended-thinking, gemini-3.1-flash-live-preview` | Hội thoại giọng nói (voice agent) | text · audio · image | audio | tools, google_search, voice, language_code, thinking_level (chỉ extended-thinking và 3.1 flash), VAD… |
| `gemini-live-1, gemini-live-duplex-1` | Hội thoại giọng nói thế hệ mới; duplex: song công, vừa nghe vừa nói, chỉ nhận giọng nói | text · audio · image | audio | tools, google_search, voice, system_instruction, thinking_level (live-1: minimal · low · medium · high; duplex: low · medium · high), session_resumption; live-1: VAD (cả thủ công), activity_handling; duplex: KHÔNG nhận automatic_activity_detection, activity_handling (song công không có cài đặt VAD); chỉ trả lời bằng giọng nói; duplex không nhận khung text |
| `gemini-4-live-translate, gemini-3.5-live-translate-preview` | Dịch trực tiếp giọng nói → giọng nói | audio (text, image) | audio | translation (bắt buộc), voice, system_instruction, VAD, activity_handling, session_resumption |
| `gemini-transcribe-live-1, gemini-3.5-transcribe-live` | Chép lời thời gian thực | audio (text, image) | text | transcription, VAD, activity_handling, session_resumption, context_window_compression |

```bash
curl https://par.airender.vn/v1/live/models \
  -H "Authorization: Bearer par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

Danh sách thật lấy từ tài khoản Google đang chạy và có thể thêm model mới (ví dụ bản dịch / hội thoại mới hơn). Gọi GET /v1/live/models để xem trường kind (conversation / translate / transcribe), capabilities và options (giọng đọc, ngôn ngữ) của từng model.

### Ví dụ

**Trình duyệt (micro)**

```javascript
// Trình duyệt: nói vào micro, nghe Gemini trả lời (khóa trong ?key= vì WebSocket
// của trình duyệt không đặt được header; dùng khóa riêng, hạn mức thấp).
const ws = new WebSocket("wss://par.airender.vn/v1/live?key=par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
ws.onopen = () => ws.send(JSON.stringify({
  type: "setup",
  model: "google/gemini-3.8-live",
  input_modalities: ["audio", "text"],
  output_modalities: ["audio"],
  voice: "Zephyr",
  language_code: "vi-VN",
  system_instruction: "Bạn là trợ lý nói tiếng Việt, trả lời ngắn.",
}));

// Tạo AudioContext ngay trong lúc người dùng bấm nút, rồi resume(): trình duyệt mới cho phát.
const out = new AudioContext({ sampleRate: 24000 });
out.resume();
let playAt = 0;
const playing = new Set();
let mic = null;
ws.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  if (m.type === "setup_complete") startMic();
  if (m.type === "media") {                         // PCM 16-bit 24 kHz
    const pcm = new Int16Array(Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)).buffer);
    const buf = out.createBuffer(1, pcm.length, 24000);
    buf.getChannelData(0).set(Float32Array.from(pcm, (v) => v / 32768));
    const src = out.createBufferSource();
    src.buffer = buf; src.connect(out.destination);
    playAt = Math.max(playAt, out.currentTime); src.start(playAt); playAt += buf.duration;
    playing.add(src); src.onended = () => playing.delete(src);
  }
  if (m.type === "interrupted") {                   // người dùng nói chen: bỏ phần đang đệm
    playing.forEach((s) => s.stop()); playing.clear(); playAt = 0;
  }
  if (m.type === "output_transcription") console.log("Gemini:", m.transcription.text);
  if (m.type === "error") console.error(m.code, m.error);
};
ws.onclose = () => {                                // tắt micro khi phiên đóng
  mic?.stream.getTracks().forEach((t) => t.stop());
  mic?.ctx.close();
};

async function startMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  if (ws.readyState !== WebSocket.OPEN) { stream.getTracks().forEach((t) => t.stop()); return; }
  const ctx = new AudioContext({ sampleRate: 16000 });
  mic = { stream, ctx };
  const source = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(2048, 1, 1);          // ~128 ms mỗi khung
  node.onaudioprocess = (ev) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const f = ev.inputBuffer.getChannelData(0);
    const pcm = Int16Array.from(f, (v) => Math.max(-1, Math.min(1, v)) * 32767);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)));
    ws.send(JSON.stringify({ type: "audio", mime_type: "audio/pcm;rate=" + ctx.sampleRate, data: b64 }));
  };
  source.connect(node); node.connect(ctx.destination);
}
```

**Python**

```python
# pip install websockets
import asyncio, base64, json, websockets

KEY = "par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"

async def main():
    async with websockets.connect("wss://par.airender.vn/v1/live",
                                  additional_headers={"Authorization": f"Bearer {KEY}"},
                                  max_size=None) as ws:
        await ws.send(json.dumps({
            "type": "setup",
            "model": "google/gemini-3.8-live",
            "input_modalities": ["text"],
            "output_modalities": ["audio"],
            "voice": "Kore",
        }))
        audio = bytearray()
        async for raw in ws:
            m = json.loads(raw)
            if m["type"] == "setup_complete":
                await ws.send(json.dumps({"type": "text", "text": "Chào bạn, hôm nay thế nào?"}))
            elif m["type"] == "media":
                audio += base64.b64decode(m["data"])      # PCM 16-bit mono 24 kHz
            elif m["type"] == "output_transcription":
                print("Gemini:", m["transcription"]["text"])
            elif m["type"] == "turn_complete":
                open("tra-loi.pcm", "wb").write(audio)    # ffplay -f s16le -ar 24000 -ac 1 tra-loi.pcm
                await ws.send(json.dumps({"type": "close"}))
            elif m["type"] == "error":
                raise RuntimeError(f'{m.get("code", "error")}: {m.get("error")}')

asyncio.run(main())
```

**Google GenAI SDK**

```python
# pip install google-genai   (SDK chính thức của Google, đổi base_url sang ProxyAI)
import asyncio
from google import genai
from google.genai import types

client = genai.Client(api_key="par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
                      http_options={"base_url": "https://par.airender.vn", "api_version": "v1beta"})

async def main():
    config = types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore"))),
        output_audio_transcription=types.AudioTranscriptionConfig(),
    )
    async with client.aio.live.connect(model="gemini-3.8-live", config=config) as session:
        await session.send_realtime_input(text="Kể một câu chuyện cười ngắn")
        async for msg in session.receive():
            sc = msg.server_content
            if sc and sc.output_transcription:
                print(sc.output_transcription.text, end="")
            if sc and sc.turn_complete:
                break

asyncio.run(main())
```

**Dịch trực tiếp**

```json
{
  "type": "setup",
  "model": "google/gemini-3.5-live-translate-preview",
  "input_modalities": ["audio"],
  "output_modalities": ["audio"],
  "translation": {"target_language_code": "en", "echo_target_language": false},
  "voice": "Puck"
}
// Rồi gửi micro như ví dụ trình duyệt. Nhận về:
//   input_transcription  -> câu gốc (tiếng Việt)
//   output_transcription -> câu đã dịch (tiếng Anh)
//   media                -> giọng đọc bản dịch (PCM 24 kHz)
```

**Chép lời**

```json
{
  "type": "setup",
  "model": "google/gemini-transcribe-live-1",
  "input_modalities": ["audio"],
  "output_modalities": ["text"],
  "transcription": {
    "language_codes": ["vi", "en"],
    "custom_vocabulary": ["ProxyAI", "AIRender", "Nano Banana"]
  },
  "automatic_activity_detection": {"silence_duration_ms": 800},
  "interim_transcript_timestamp_enabled": true,
  "session_resumption": true
}
// interim_input_transcription: bản tạm (đang nói)
// input_transcription:         bản cuối của mỗi đoạn
```

**Bấm-để-nói**

```javascript
// Tự điều khiển lượt nói (bấm-để-nói): tắt VAD trong setup
{"type": "setup", "model": "google/gemini-3.8-live", "input_modalities": ["audio"],
 "output_modalities": ["audio"], "automatic_activity_detection": {"disabled": true},
 "activity_handling": "NO_INTERRUPTION"}
// Khi người dùng nhấn nút:   {"type": "activity_start"}
// ... gửi các khung audio ...
// Khi người dùng nhả nút:    {"type": "activity_end"}
```

**Function calling**

```javascript
// setup có function
{"type": "setup", "model": "google/gemini-3.8-live", "input_modalities": ["text", "audio"],
 "output_modalities": ["audio"], "google_search": true,
 "tools": [{"name": "get_weather", "description": "Thời tiết hiện tại của một thành phố",
            "parameters": {"type": "object", "properties": {"city": {"type": "string"}},
                           "required": ["city"]}}]}
// Nhận:  {"type": "tool_call", "tool_call": {"id": "call-1", "name": "get_weather", "arguments": {"city": "Hà Nội"}}}
// Trả:   {"type": "tool_response", "tool_responses": [{"id": "call-1", "name": "get_weather", "content": {"temp_c": 26}}]}
```

### Khung setup (khung đầu tiên)

| Trường | Giá trị | Model | Ghi chú |
| --- | --- | --- | --- |
| `type` | "setup" | tất cả | Khung đầu tiên, gửi trong 10 giây sau khi kết nối. |
| `model` | "google/gemini-3.8-live" | tất cả | Có hoặc không tiền tố google/ đều được. |
| `input_modalities` | ["text", "audio", "image"] | tất cả | Tập con không rỗng; gửi khung text cần có "text". |
| `output_modalities` | ["audio"] hoặc ["text"] | tất cả | Hội thoại và dịch: ["audio"]. Chép lời: ["text"]. |
| `system_instruction` | "Trả lời ngắn gọn." | tất cả | Chỉ dẫn hệ thống. |
| `voice` | "Zephyr", "Kore", "Puck"… | hội thoại, dịch | Giọng đọc; bỏ trống = giọng mặc định của model. |
| `language_code` | "vi-VN" | hội thoại | Ngôn ngữ giọng nói (BCP-47). |
| `thinking_level` | low · medium · high (extended-thinking, live-duplex-1); minimal · low · medium · high (3.1 flash, live-1) | gemini-3.8-live-extended-thinking, gemini-3.1-flash-live-preview, gemini-live-1, gemini-live-duplex-1 | Mức suy nghĩ trước khi nói. gemini-3.8-live không nhận trường này (lỗi "Thinking level is not supported for this model"). Mức của từng model: thinking_levels trong GET /v1/live/models. |
| `media_resolution` | low · medium · high | hội thoại | Độ phân giải ảnh / khung hình gửi vào (mặc định medium). Model chép lời bỏ qua trường này. |
| `tools` | [{name, description, parameters, behavior?}] | hội thoại | Function calling; behavior "NON_BLOCKING" = chạy nền, model nói tiếp. |
| `google_search` | true | hội thoại | Cho model tra Google. |
| `context_window_compression` | {"trigger_tokens": 104857, "target_tokens": 52428} | hội thoại, chép lời | Tự rút gọn ngữ cảnh khi dài, để phiên chạy lâu. |
| `translation` | {"target_language_code": "vi", "echo_target_language": false} | dịch | Ngôn ngữ đích. echo_target_language: có đọc lại khi người nói đã dùng đúng ngôn ngữ đích. |
| `transcription` | {language_codes, custom_vocabulary, smart, source_text} | chép lời | Xem bảng Chép lời bên dưới. |
| `automatic_activity_detection` | {disabled, start_of_speech_sensitivity, end_of_speech_sensitivity, prefix_padding_ms, silence_duration_ms} | tất cả, trừ gemini-live-duplex-1 | Nhận biết lúc bắt đầu / dừng nói (VAD). Độ nhạy: 1 = cao, 2 = thấp. |
| `activity_handling` | START_OF_ACTIVITY_INTERRUPTS · NO_INTERRUPTION | tất cả, trừ gemini-live-duplex-1 | Người dùng nói chen có ngắt lời model không. |
| `interim_transcript_timestamp_enabled` | true | chép lời | Thêm mốc thời gian cho bản chép tạm. |
| `session_resumption · session_token` | true · "<token>" | tất cả | Bật để nhận session_token; nối lại phiên bằng session_token ở setup mới, cùng khóa API đã mở phiên. |

Trường không dùng được với loại model đó trả lỗi invalid_request (mã đóng 1007). Model dịch không nhận media_resolution, thinking_level, context_window_compression, tools, google_search và language_code; model chép lời không nhận voice, tools, thinking_level và language_code; gemini-3.8-live không nhận thinking_level; gemini-live-1 và gemini-live-duplex-1 chỉ trả lời bằng giọng nói (output_modalities ["text"] bị từ chối); gemini-live-duplex-1 không nhận khung text (lỗi "Text and discrete content inputs are not supported for this model"); gemini-live-duplex-1 không nhận automatic_activity_detection và activity_handling (lỗi "automatic_activity_detection is unsupported (full-duplex has no VAD settings)"), kể cả VAD thủ công. Các model Live hiện có không nhận proactive_audio, proactive_video, enable_affective_dialog, turn_coverage. Lỗi cấu hình không tính tiền và không làm tài khoản bị nghỉ. Tên trường viết snake_case hoặc camelCase đều được, nhưng không gửi cùng một trường hai lần.

### Chép lời: trường transcription

| Trường | Ý nghĩa |
| --- | --- |
| `language_codes` | Ngôn ngữ người nói, ví dụ ["vi", "en"]: giúp chép đúng hơn. |
| `custom_vocabulary` | Từ riêng (tên người, thương hiệu, thuật ngữ) để chép đúng chính tả. |
| `smart` | Chép thông minh: bỏ từ đệm, sửa câu cho dễ đọc. |
| `source_text` | Văn bản gốc (kịch bản) để đối chiếu khi chép. |
| `speaker_labels, word_timestamps` | Không có ở Live (Google từ chối phiên). Cần tách người nói hoặc mốc thời gian từng từ: dùng Chép lời file (POST /v1/audio/transcriptions). |

### Khung gửi lên (sau setup_complete)

| type | Trường | Ý nghĩa |
| --- | --- | --- |
| `text` | text | Gửi một câu chữ (cần "text" trong input_modalities). |
| `audio` | mime_type "audio/pcm;rate=16000", data (base64) | PCM 16-bit mono little-endian, 8–192 kHz (khác 16 kHz sẽ được đổi về 16 kHz). Nên gửi mỗi 40–100 ms. |
| `image` | mime_type "image/jpeg", data (base64) | Ảnh / khung hình camera hoặc màn hình (khoảng 1 khung/giây là đủ). |
| `media_end` | — | Báo đã ngắt micro (hết luồng âm thanh). |
| `activity_start · activity_end` | — | Tự báo bắt đầu / dừng nói khi tắt VAD (automatic_activity_detection.disabled = true). |
| `tool_response` | tool_responses: [{id, name, content, will_continue?}] | Trả kết quả function cho model. |
| `context_update` | system_instruction?, tools?, google_search? | Đổi chỉ dẫn hoặc công cụ giữa phiên. |
| `close` | — | Kết thúc phiên. |

### Khung nhận về

| type | Trường | Ý nghĩa |
| --- | --- | --- |
| `session_opened` | model | Đã nhận setup, đang mở phiên. |
| `setup_complete` | — | Sẵn sàng: bắt đầu gửi âm thanh / chữ. Phiên được tính tiền từ lúc này. |
| `media` | mime_type "audio/l16;rate=24000", data | Âm thanh trả lời: PCM 16-bit mono 24 kHz, base64. |
| `text · thought` | text | Chữ trả lời / suy nghĩ của model. |
| `input_transcription` | transcription {text, finished, duration_ms, language_code} | Lời người dùng (dịch: câu gốc; chép lời: bản cuối). |
| `interim_input_transcription` | transcription | Bản chép tạm, cập nhật liên tục (chép lời). |
| `output_transcription` | transcription | Lời model nói (dịch: câu đã dịch). |
| `tool_call · tool_call_cancellation` | tool_call {id, name, arguments} · tool_call_ids | Model gọi function / hủy lời gọi. |
| `grounding` | grounding | Nguồn khi dùng google_search. |
| `interrupted` | — | Người dùng nói chen: dừng phát âm thanh đang đệm. |
| `generation_complete · turn_complete` | — | Model nói xong / hết lượt. |
| `session_resumption` | session_token, resumable | Mã để nối lại phiên. |
| `go_away` | time_left | Phiên sắp bị Google đóng: mở phiên mới (dùng session_token để nối tiếp). |
| `usage` | raw | Số token phía Google (tham khảo). |
| `error` | error, code (có thể không có) | Lỗi; sau đó phiên đóng. |
| `closed` | — | Phiên đã đóng. |

### Đóng phiên và lỗi

| Mã | Ý nghĩa |
| --- | --- |
| `1000` | Kết thúc bình thường (hoặc phiên đủ 60 phút). |
| `1007 · invalid_request` | Setup sai: thiếu trường, trường không dùng được với model này, khung đầu không phải setup. |
| `1008 · invalid_api_key, model_not_allowed, key_*, permission_denied` | Khóa sai / hết hạn / bị khóa, model không được phép, hết hạn mức hoặc ngân sách; session_token của khóa khác. |
| `1009 · frame_too_large, prompt_too_long` | Một khung lớn hơn 8 MiB, hoặc chữ quá dài để bộ lọc nội dung kiểm tra. |
| `1011 · upstream_error, upstream_timeout, account_unavailable` | Lỗi phía Google hoặc tạm hết tài khoản: thử lại sau ít giây. |

Trên /v1/live lỗi đến dưới dạng khung {"type": "error", "code", "error"} (code có thể không có) rồi phiên đóng với mã ở bảng trên; trên đường dẫn Gemini lỗi nằm ở mã đóng và lý do đóng (giống Google).

### Mẹo dùng tốt
- Âm thanh vào: PCM 16 kHz mono, khung 40–100 ms. Âm thanh ra: PCM 24 kHz, phát nối tiếp theo thứ tự nhận; khi có interrupted thì xóa hàng đợi phát.
- Nhận go_away nghĩa là Google sắp đóng phiên (phiên âm thanh của Google thường kéo dài khoảng 10–15 phút): bật session_resumption và mở phiên mới với session_token cuối cùng (cùng khóa API) để nối tiếp ngữ cảnh.
- Phiên dài: thêm context_window_compression để ngữ cảnh không vượt giới hạn.
- Ồn hoặc nhiều người nói: giảm start_of_speech_sensitivity (2 = thấp), tăng silence_duration_ms, hoặc dùng bấm-để-nói (activity_start / activity_end).
- Cùng một khóa có thể mở nhiều phiên song song trong giới hạn concurrency của khóa; mỗi phiên tính là một yêu cầu đang chạy.

## Lỗi cấu hình Live thường gặp

| Lỗi | Nguyên nhân | Sửa |
|---|---|---|
| `Thinking level is not supported for this model.` | Gửi `thinking_level` cho `gemini-3.8-live` | Bỏ trường này, hoặc dùng `gemini-3.8-live-extended-thinking` |
| `diarization is not supported in BidiGenerateContent.` | Gửi `speaker_labels` cho model chép lời Live | Bỏ trường này; tách người nói qua `/v1/audio/transcriptions` |
| `word_timestamp is not supported in BidiGenerateContent.` | Gửi `word_timestamps` | Bỏ trường này |
| `live input modality "video" is unavailable` | `input_modalities` có `video` | Dùng `image` |
| `activity_handling must be start_of_activity_interrupts or no_interruption` | Giá trị khác | Dùng một trong hai giá trị |
| `... không hỗ trợ ...` / `invalid_request` | Trường không thuộc loại model (bảng Các model Live) | Bỏ trường đó |
| `model_not_available` | Model đã bỏ (`gemini-4-live`, `genie-4`…) | Dùng `gemini-3.8-live` |
| `response modalities` / `TEXT` với `gemini-live-1`, `gemini-live-duplex-1` | Hai model này chỉ trả lời bằng giọng nói | Đặt `output_modalities: ["audio"]` (SDK của Google: `response_modalities: ["AUDIO"]`) |
| `Text and discrete content inputs are not supported for this model.` | Gửi khung `text` cho `gemini-live-duplex-1` | Model song công chỉ nhận giọng nói: gửi `audio`, đặt `input_modalities: ["audio"]` |
| `session_in_use` / `session is already connected to an existing client` | Nối lại phiên bằng `session_token` khi kết nối cũ còn mở | Đóng hẳn WebSocket cũ (gửi `{"type":"close"}`) rồi mới nối lại; mỗi `session_token` chỉ dùng cho một kết nối |

Sau lỗi, phiên đóng (mã đóng 1007 hoặc 1011). Sửa cấu hình rồi mở phiên mới; **đừng thử lại nguyên cấu hình cũ**.

## Chép lời file ghi âm

_POST /v1/audio/transcriptions: tải file ghi âm lên, nhận bản chép lời, tách người nói, phụ đề; tính theo độ dài âm thanh_

Tải một file ghi âm có sẵn (cuộc họp, bài giảng, cuộc gọi) lên để nhận cả bản chép lời trong một lần gọi. API giống POST /v1/audio/transcriptions của OpenAI, gửi dạng multipart. Muốn chép ngay trong lúc nói thì dùng model Live chép lời (mục Model Live).

> **Tính tiền theo độ dài âm thanh**
>
> Âm thanh tính 25 token mỗi giây (90.000 token một giờ) theo giá token vào; chữ chép ra tính theo giá token ra. Khóa phải còn đủ số dư cho độ dài ước tính của file.

### Các model chép lời file

| Model | Giá 1M token vào / ra | Một giờ ghi âm | Ghi chú |
| --- | --- | --- | --- |
| `google/gemini-transcribe-1` | $2.50 / $15 | khoảng $0.43 | Mặc định khi không gửi model. |
| `google/gemini-3.5-transcribe` | $3.50 / $21 | khoảng $0.60 | — |

### Ví dụ

**curl**

```bash
curl https://par.airender.vn/v1/audio/transcriptions \
  -H "Authorization: Bearer par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -F model=google/gemini-transcribe-1 \
  -F file=@hop.m4a \
  -F language=vi \
  -F speaker_labels=true \
  -F response_format=diarized_json
```

**Python (openai)**

```python
# pip install openai   (SDK của OpenAI, đổi base_url sang ProxyAI)
from openai import OpenAI

client = OpenAI(base_url="https://par.airender.vn/v1", api_key="par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", timeout=900)
with open("hop.m4a", "rb") as f:
    r = client.audio.transcriptions.create(
        model="google/gemini-transcribe-1",
        file=f,
        language="vi",
        response_format="json",
    )
print(r.text)
```

**JavaScript**

```javascript
// Trình duyệt hoặc Node 18+: gửi file người dùng chọn
const form = new FormData();
form.append("model", "google/gemini-transcribe-1");
form.append("file", file);                 // File từ <input type="file" accept="audio/*">
form.append("language", "vi");
form.append("speaker_labels", "true");
form.append("response_format", "diarized_json");

const res = await fetch("https://par.airender.vn/v1/audio/transcriptions", {
  method: "POST",
  headers: { Authorization: "Bearer par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" },
  body: form,
});
const doc = JSON.parse((await res.text()).trim());  // file dài: có dấu cách ở đầu
if (!res.ok || doc.error) throw new Error(doc.error?.message || res.status);
for (const s of doc.segments) console.log(`${s.speaker}: ${s.text}`);
```

**Tổng kết cuộc họp**

```bash
# Bước 2: tổng kết cuộc họp từ bản chép lời
curl https://par.airender.vn/v1/chat/completions \
  -H "Authorization: Bearer par_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "google/gemini-4-hydrogen",
    "messages": [
      {"role": "system", "content": "Bạn là thư ký cuộc họp. Viết biên bản: tóm tắt, quyết định, việc cần làm (người phụ trách, hạn), vấn đề còn mở."},
      {"role": "user", "content": "Bản chép lời:\nNgười nói A: ...\nNgười nói B: ..."}
    ]
  }'
```

### Trường của form

| Trường | Giá trị | Ý nghĩa |
| --- | --- | --- |
| `file` | file, bắt buộc | mp3, m4a, wav, ogg, flac, aac, opus, webm, mp4. Tối đa 100 MB (khoảng 3 giờ m4a 64 kbit/s). |
| `model` | google/gemini-transcribe-1 | Model chép lời file (không dùng model Live ở đây). |
| `language` | vi, en… (lặp lại được) | Ngôn ngữ người nói; khai đúng thì chép chính xác hơn. Bỏ trống để tự nhận. |
| `custom_vocabulary` | string (lặp lại được) | Tên người, thương hiệu, thuật ngữ cần chép đúng chính tả. |
| `speaker_labels` | true | Tách người nói (nên dùng với response_format diarized_json). |
| `word_timestamps` | true | Mốc thời gian từng từ. |
| `smart_transcription` | true | Chép thông minh: bỏ từ đệm, câu gọn. Không dùng cùng speaker_labels, word_timestamps. |
| `source_text` | string | Văn bản gốc (kịch bản) để đối chiếu khi chép. |
| `temperature` | 0–2 | — |
| `response_format` | json · diarized_json · verbose_json · text · srt · vtt | Mặc định json. |
| `stream` | — | Chưa hỗ trợ (trả 400). Cần chữ hiện dần thì dùng model Live chép lời. |

### Dạng kết quả

| response_format | Kết quả |
| --- | --- |
| `json` | {"text", "usage"}: cả bản chép lời. |
| `diarized_json` | Thêm segments [{speaker, start, end, text}]: hợp để làm biên bản theo người nói. |
| `verbose_json` | Thêm duration và segments có mốc thời gian (tự dựng phụ đề được). |
| `text` | Chữ thuần. |
| `srt · vtt` | File phụ đề. |

### File dài
- Một giờ ghi âm chép mất vài phút: đặt thời gian chờ đọc của HTTP client ít nhất 15 phút.
- Chép lâu hơn 80 giây thì máy chủ trả 200 ngay và gửi dấu cách định kỳ để giữ kết nối, rồi mới gửi kết quả. Trình đọc JSON bỏ qua dấu cách ở đầu, nên file dài hãy dùng json, diarized_json hoặc verbose_json.
- Lỗi xảy ra sau khi đã giữ kết nối nằm trong thân JSON ({"error": {…}}) với mã 200: luôn kiểm tra trường error.
- File lớn hơn 100 MB: nén sang m4a / mp3 mono 32–64 kbit/s, hoặc cắt thành nhiều phần.

## Mã lỗi chung

_Lỗi trả về dạng {"error": {"code", "message"}}_

| HTTP | Mã | Ý nghĩa |
| --- | --- | --- |
| 401 | `invalid_api_key` | Thiếu hoặc sai khóa API. |
| 401 | `key_revoked / key_expired / key_disabled` | Khóa đã bị thu hồi, hết hạn hoặc đang tắt. |
| 403 | `model_not_allowed` | Khóa không được phép dùng model này (xem “Model được phép” của khóa). |
| 403 | `model_not_priced` | Model chưa có giá nên khóa có hạn mức USD chưa dùng được; nhờ quản trị đặt giá. |
| 403 | `ip_not_allowed` | IP gọi tới không nằm trong danh sách IP được phép của khóa. |
| 400 | `model_prefix_required` | Tên model thiếu tiền tố codex/ hoặc google/ (và không có alias tương ứng). |
| 400 | `unsupported_for_provider` | Endpoint này không hỗ trợ cho codex/ (VD: /v1/responses, audio, video). |
| 400 | `prompt_blocked` | Prompt chứa nội dung bị bộ lọc chặn; sửa prompt rồi gửi lại. |
| 400 | `prompt_too_long` | Prompt quá dài để bộ lọc kiểm tra; rút ngắn prompt. |
| 403 | `key_locked` | Khóa bị tạm khóa. Có hai trường hợp: gửi nhiều prompt bị bộ lọc chặn (khóa đến hết ngày), hoặc AI (Google / OpenAI) từ chối nhiều yêu cầu vì vi phạm chính sách nội dung (mặc định 3 lần trong 15 phút thì khóa 60 phút). Giờ mở lại có trong thông báo lỗi và header Retry-After; nhờ quản trị mở lại nếu cần. |
| 429 | `key_rate_limited / key_concurrency_limited` | Vượt số yêu cầu/phút hoặc số yêu cầu đồng thời của khóa. |
| 429 | `daily_quota_exhausted / monthly_quota_exhausted` | Vượt giới hạn ngày/tháng (yêu cầu, USD, ảnh) của khóa. |
| 429 | `budget_exhausted` | Khóa đã dùng hết số dư; liên hệ để nạp thêm, giữ nguyên khóa. |
| 429 | `ip_locked` | IP nhập sai khóa quá nhiều lần, bị khóa tạm thời. |
| 503 | `no_account_available / pool_busy` | Hệ thống đang bận. Thử lại sau vài giây (xem header Retry-After). |
| 502 / 504 | `upstream_error / upstream_timeout / codex_unavailable / codex_timeout` | Model phía sau trả lỗi hoặc quá thời gian chờ. Thử lại sau. |

### Phản hồi giữ kết nối (X-PAR-Held)

Yêu cầu chạy lâu (ảnh 4K/8K, tách lớp, video) có thể được trả `200` sớm kèm header `X-PAR-Held: 1` để giữ kết nối qua proxy/CDN; máy chủ gửi dấu cách trong lúc chờ rồi mới gửi JSON. Khi đó mã HTTP luôn là 200: lỗi xảy ra sau đó nằm trong JSON dạng `{"error": {...}}`. Luôn kiểm tra trường `error` trước khi đọc kết quả.

```python
r = requests.post(url, headers=headers, json=body, timeout=600)
data = r.json()  # bỏ qua dấu cách ở đầu
if r.status_code >= 400 or "error" in data:
    raise RuntimeError(data["error"]["message"])
```

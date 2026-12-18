/**
 * Hợp đồng giao tiếp Dịch Cabin trực tiếp: trình duyệt ⇄ máy chủ Dịch AI (relay) ⇄ ProxyAI Live.
 *
 * File này là ranh giới giữa phần máy chủ (agent A) và phần giao diện (agent B): cả hai import từ đây,
 * KHÔNG agent nào tự đổi file này. Cần đổi thì ghi vào "Câu hỏi mở" trong docs/cabin-live/KE-HOACH.md.
 *
 * Thuần JS, không require gì: dùng được cả ở Node (relay) lẫn component client.
 * Chi tiết từng khung: docs/cabin-live/KE-HOACH.md, mục 4.
 */

/** Đường dẫn WebSocket cùng origin với trang (cookie đăng nhập next-auth đi kèm khi bắt tay). */
const CABIN_WS_PATH = '/api/cabin/ws';

/** Phiên bản giao thức: client gửi trong khung start, relay từ chối nếu khác. */
const CABIN_PROTOCOL_VERSION = 1;

/** Chế độ. Giai đoạn 1 chỉ có translate. */
const CABIN_MODES = ['translate'];

/**
 * Nguồn âm thanh. mic: phiên dịch theo câu bằng model hội thoại, có giọng đọc.
 * tab: phụ đề trực tiếp (chép lời rồi dịch từng đoạn bằng model chữ) nếu quản trị đã bật và có giá;
 * không thì chạy như mic.
 */
const CABIN_SOURCES = ['mic', 'tab'];

/**
 * Ngôn ngữ đích. [mã gửi lên Google (target_language_code), tên tiếng Việt].
 * Mã đã đối chiếu với options.languages của google/gemini-4-live-translate (GET /v1/live/models,
 * 18/12/2026: 78 mã). Relay vẫn phải kiểm tra lại với danh sách lấy lúc chạy.
 */
const CABIN_LANGUAGES = [
  ['vi', 'Tiếng Việt'], ['en', 'Tiếng Anh'], ['zh-Hans', 'Tiếng Trung giản thể'], ['zh-Hant', 'Tiếng Trung phồn thể'],
  ['ja', 'Tiếng Nhật'], ['ko', 'Tiếng Hàn'], ['fr', 'Tiếng Pháp'], ['de', 'Tiếng Đức'], ['es', 'Tiếng Tây Ban Nha'],
  ['ru', 'Tiếng Nga'], ['th', 'Tiếng Thái'], ['id', 'Tiếng Indonesia'], ['lo', 'Tiếng Lào'], ['km', 'Tiếng Khmer'],
  ['pt-BR', 'Tiếng Bồ Đào Nha'], ['it', 'Tiếng Ý'], ['ar', 'Tiếng Ả Rập'], ['hi', 'Tiếng Hindi'],
];

/** Âm thanh: client gửi PCM16 mono 16 kHz, mỗi khung 40–100 ms; relay trả PCM16 mono 24 kHz. */
const CABIN_AUDIO_IN_RATE = 16000;
const CABIN_AUDIO_OUT_RATE = 24000;
/** Khung audio lớn nhất relay nhận (byte base64). 100 ms PCM16 16 kHz ≈ 4,3 KB base64; cho dư. */
const CABIN_MAX_AUDIO_FRAME_B64 = 64 * 1024;

/** Client → relay. */
const C2S = {
  START: 'start',         // {type, v, mode, source, target_lang, voice?, echo?, source_lang?, credit_micro_per_min?, pipeline?}
                          // source_lang: ngôn ngữ người nói (mã trong CABIN_LANGUAGES hoặc 'auto'), chỉ dùng cho phụ đề tab
                          // credit_micro_per_min, pipeline: giá và kiểu phiên trình duyệt đã hiện cho người dùng;
                          // relay so với giá lúc mở phiên, khác thì báo lỗi quote_changed và không trừ tiền
  AUDIO: 'audio',         // {type, data}  data = base64 PCM16 16 kHz mono
  MEDIA_END: 'media_end', // {type}        người dùng tắt micro / tab ngừng phát nhưng chưa kết thúc
  STOP: 'stop',           // {type}        kết thúc phiên
  PING: 'ping',           // {type}        tuỳ chọn; relay trả pong
};

/** Relay → client. */
const S2C = {
  READY: 'ready',               // {type, session_id, credit_micro_per_min, balance_micro, max_minutes, pipeline, viewer_id}
                                // viewer_id: id tài khoản đang đăng nhập (cookie) mà relay tính tiền
                                // pipeline: 'voice' (relay gửi AUDIO) | 'subtitle' (chỉ chữ, trình duyệt tự đọc)
  SOURCE: 'source',             // {type, seg, text, final, rev?}  câu gốc (từ input_transcription)
  TRANSLATED: 'translated',     // {type, seg, text, final}  câu đã dịch (từ output_transcription)
  AUDIO: 'audio',               // {type, data}  base64 PCM16 24 kHz mono, giọng đọc bản dịch
  INTERRUPTED: 'interrupted',   // {type}        xoá hàng đợi phát
  BILLING: 'billing',           // {type, seconds, charged_micro, balance_micro, minutes_left}
  LOW_BALANCE: 'low_balance',   // {type, minutes_left}  còn ≤ 1 phút
  RECONNECTING: 'reconnecting', // {type}        relay đang nối lại phía ProxyAI (go_away / lỗi 1011)
  RESUMED: 'resumed',           // {type}
  ERROR: 'error',               // {type, code, message}  sau đó relay gửi ended rồi đóng
                                // code quote_changed kèm credit_micro_per_min, pipeline (giá và kiểu phiên hiện tại)
  ENDED: 'ended',               // {type, seconds, charged_micro, balance_micro, reason}
  PONG: 'pong',
};

/**
 * Quy ước seg / text / final (relay chịu trách nhiệm chuẩn hoá, client chỉ hiển thị):
 * - seg: số nguyên tăng dần; SOURCE và TRANSLATED cùng seg là một cặp câu gốc và bản dịch.
 * - text: TOÀN BỘ chữ hiện tại của đoạn seg (không phải phần nối thêm) → client thay thế, không cộng dồn.
 * - final: true khi đoạn đã chốt; sau đó relay không gửi lại seg đó nữa, trừ khi sửa: phụ đề tab nhận bản
 *   chép lời cuối khác phần đã chốt thì gửi lại SOURCE cùng seg kèm rev (1, 2…), và nếu khác đáng kể
 *   (số, phủ định…) thì gửi thêm TRANSLATED final mới cho seg đó. Client thay chữ như thường.
 */

/** Chữ relay gửi thay bản dịch khi một đoạn phụ đề không dịch được (trình duyệt không đọc thành tiếng). */
const CABIN_UNTRANSLATED = '(chưa dịch được đoạn này)';

/** Mã lỗi gửi cho client (message là câu tiếng Việt hiển thị thẳng). */
const CABIN_ERRORS = {
  UNAUTHORIZED: 'unauthorized',               // chưa đăng nhập / bị khoá / origin sai
  DISABLED: 'disabled',                       // quản trị tắt tính năng
  INSUFFICIENT_CREDIT: 'insufficient_credit', // không đủ 1 phút lúc bắt đầu, hoặc hết giữa chừng
  BUSY: 'busy',                               // vượt số phiên đồng thời (của user hoặc toàn hệ thống)
  INVALID: 'invalid',                         // khung sai, ngôn ngữ không hỗ trợ, sai phiên bản giao thức
  TOO_LONG: 'too_long',                       // quá cabin_max_minutes
  UPSTREAM: 'upstream',                       // ProxyAI lỗi, đã thử nối lại không được
  IDLE: 'idle',                               // không nhận audio quá lâu
  ADMIN_ENDED: 'admin_ended',                 // quản trị dừng phiên
  QUOTE_CHANGED: 'quote_changed',             // giá/kiểu phiên đã đổi so với lúc trình duyệt hiện; chưa trừ tiền
};

/** Lý do kết thúc ghi vào ended.reason và bảng cabin_sessions.end_reason. */
// server_restart: phiên còn mở khi máy chủ khởi động lại (closeOrphans), không biết thời lượng thật.
const CABIN_END_REASONS = ['user', 'disconnect', 'server_restart', ...Object.values(CABIN_ERRORS)];

module.exports = {
  CABIN_WS_PATH, CABIN_PROTOCOL_VERSION, CABIN_MODES, CABIN_SOURCES, CABIN_LANGUAGES,
  CABIN_AUDIO_IN_RATE, CABIN_AUDIO_OUT_RATE, CABIN_MAX_AUDIO_FRAME_B64,
  C2S, S2C, CABIN_ERRORS, CABIN_END_REASONS, CABIN_UNTRANSLATED,
};

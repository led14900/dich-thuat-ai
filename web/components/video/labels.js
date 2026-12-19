/** Nhãn hiển thị cho Thuyết minh video. */
export const VIDEO_STATUS = {
  queued: ['Đang chờ', 'bg-slate-100 text-slate-700'],
  running: ['Đang xử lý', 'bg-blue-50 text-blue-700'],
  done: ['Hoàn tất', 'bg-emerald-50 text-emerald-700'],
  failed: ['Lỗi', 'bg-red-50 text-red-700'],
  canceled: ['Đã huỷ', 'bg-slate-100 text-slate-600'],
  cancelled: ['Đã huỷ', 'bg-slate-100 text-slate-600'],
  out_of_credit: ['Hết credit', 'bg-amber-50 text-amber-800'],
};

export const STAGES = [
  ['fetch', 'Lấy âm thanh'],
  ['transcribe', 'Chép lời'],
  ['translate', 'Dịch'],
  ['voice', 'Tạo giọng AI'],
  ['mux', 'Ghép video'],
];
export const STAGE_LABEL = Object.fromEntries(STAGES);

export const isActiveStatus = (s) => s === 'queued' || s === 'running';

/** Giọng AI (Gemini TTS) cho ô chọn. */
export const AI_VOICES = [
  ['Kore', 'Kore (nữ, rõ ràng)'],
  ['Aoede', 'Aoede (nữ, nhẹ nhàng)'],
  ['Leda', 'Leda (nữ, trẻ trung)'],
  ['Zephyr', 'Zephyr (nữ, tươi sáng)'],
  ['Charon', 'Charon (nam, kể chuyện)'],
  ['Puck', 'Puck (nam, vui tươi)'],
  ['Orus', 'Orus (nam, chắc giọng)'],
  ['Fenrir', 'Fenrir (nam, sôi nổi)'],
];

export const VOICE_LABEL = { none: 'Chỉ phụ đề', browser: 'Giọng trình duyệt', ai: 'Giọng AI' };

/** Ngôn ngữ nguồn (mã gửi cho bước chép lời). */
export const SOURCE_LANGS = [
  ['en', 'Tiếng Anh'], ['vi', 'Tiếng Việt'], ['zh', 'Tiếng Trung'], ['ja', 'Tiếng Nhật'], ['ko', 'Tiếng Hàn'],
  ['fr', 'Tiếng Pháp'], ['de', 'Tiếng Đức'], ['es', 'Tiếng Tây Ban Nha'], ['ru', 'Tiếng Nga'], ['th', 'Tiếng Thái'],
  ['id', 'Tiếng Indonesia'], ['lo', 'Tiếng Lào'], ['km', 'Tiếng Khmer'], ['pt', 'Tiếng Bồ Đào Nha'], ['it', 'Tiếng Ý'],
  ['ar', 'Tiếng Ả Rập'], ['hi', 'Tiếng Hindi'],
];
export const SOURCE_LANG_LABEL = Object.fromEntries(SOURCE_LANGS);

/** Tên hiển thị của video. */
export function videoTitle(v) {
  const s = v?.source || {};
  return v?.title || s.title || s.name || (s.videoId ? `YouTube ${s.videoId}` : `Video #${v?.id ?? ''}`);
}

export const sizeLabel = (b) => (b < 1024 * 1024
  ? `${Math.max(1, Math.round(b / 1024)).toLocaleString('vi-VN')} KB`
  : b < 1024 ** 3
    ? `${(b / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`
    : `${(b / 1024 ** 3).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} GB`);

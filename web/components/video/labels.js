/** Nhãn hiển thị cho Thuyết minh video. */
export const VIDEO_STATUS = {
  queued: ['Đang chờ', 'bg-slate-100 text-slate-700'],
  running: ['Đang xử lý', 'bg-blue-50 text-blue-700'],
  done: ['Hoàn tất', 'bg-emerald-50 text-emerald-700'],
  failed: ['Lỗi', 'bg-red-50 text-red-700'],
  canceled: ['Đã huỷ', 'bg-slate-100 text-slate-600'],
  partial: ['Đã lưu một phần', 'bg-amber-50 text-amber-800'], // chỉ khi ngoại tuyến: bản lưu dở trên máy
};

export const STAGES = [
  ['fetch', 'Lấy âm thanh'],
  ['separate', 'Tách nhạc nền'],
  ['transcribe', 'Chép lời'],
  ['translate', 'Dịch'],
  ['review', 'Duyệt cách đọc'],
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

/** Giọng mẫu VieNeu (tên đúng như máy chủ VieNeu; trùng VIENEU_VOICES trong server/video.js). */
export const VIENEU_VOICES = [
  ['Hải Đăng', 'Hải Đăng (nam, mặc định)'], ['Mai Anh', 'Mai Anh (nữ)'], ['Thiện Minh', 'Thiện Minh (nam)'],
  ['Trúc Ly', 'Trúc Ly (nữ)'], ['Quang Sơn', 'Quang Sơn (nam, Trung)'], ['Ngọc Trân', 'Ngọc Trân (nữ, Trung)'],
  ['Thùy Dung', 'Thùy Dung (nữ, Nam)'], ['Ngọc Huyền', 'Ngọc Huyền (nữ)'], ['Thiền Tâm Đức', 'Thiền Tâm Đức (nam)'], ['Adam bựa', 'Adam bựa (nam, giọng Nam)'],
];

export const VOICE_LABEL = { none: 'Chỉ phụ đề', browser: 'Giọng trình duyệt', ai: 'Giọng AI' };
/** Nhãn giọng của một video (giọng AI đọc bằng VieNeu ghi riêng). */
export const voiceLabel = (v) => (v?.voice === 'ai' && v?.tts_engine === 'vieneu' ? 'Giọng Việt - VieNeu' : VOICE_LABEL[v?.voice] || 'Chỉ phụ đề');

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

export { sizeLabel } from '@/components/format';

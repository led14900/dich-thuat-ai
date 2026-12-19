'use client';
/**
 * Giọng đọc của trình duyệt theo ngôn ngữ. Máy không có giọng của ngôn ngữ đích (VD Chrome trên Windows thường
 * không có giọng tiếng Việt) thì trình duyệt đọc bằng giọng mặc định, thường là tiếng Anh: phải báo cho người dùng.
 */
import { useEffect, useState } from 'react';

export function supportsSpeech() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/** Giọng đúng ngôn ngữ (khớp cả vùng trước, rồi tới mã chính). null nếu không có. */
export function pickVoice(lang) {
  const voices = window.speechSynthesis.getVoices();
  const tag = (v) => String(v.lang || '').replace('_', '-').toLowerCase();
  const primary = lang.split('-')[0].toLowerCase();
  return voices.find((v) => tag(v) === lang.toLowerCase()) || voices.find((v) => tag(v).split('-')[0] === primary) || null;
}

/** true/false: máy có giọng cho lang không; null khi chưa biết (danh sách giọng nạp chậm) hoặc không cần kiểm tra. */
export function useHasVoice(lang, enabled = true) {
  const [has, setHas] = useState(null);
  useEffect(() => {
    if (!enabled || !lang || !supportsSpeech()) { setHas(null); return undefined; }
    const ss = window.speechSynthesis;
    const check = () => { if (ss.getVoices().length) setHas(!!pickVoice(lang)); };
    check();
    ss.addEventListener?.('voiceschanged', check);
    return () => ss.removeEventListener?.('voiceschanged', check);
  }, [lang, enabled]);
  return has;
}

export const NO_VOICE_HINT = 'Máy bạn chưa có giọng đọc cho ngôn ngữ này, trình duyệt sẽ đọc bằng giọng tiếng Anh nên không phát. '
  + 'Bạn hãy mở trang bằng Microsoft Edge (có sẵn giọng tiếng Việt và nhiều thứ tiếng), cài thêm giọng đọc trong cài đặt máy, '
  + 'hoặc chọn Giọng AI.';

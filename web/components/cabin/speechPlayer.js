'use client';
/**
 * Đọc bản dịch bằng giọng có sẵn của trình duyệt (speechSynthesis), dùng cho phụ đề trực tiếp
 * của âm thanh tab: không tốn thêm credit và không phải chờ máy chủ tạo giọng.
 *
 * Bản dịch tiếng Việt thường dài hơn lời gốc, nên đọc theo hàng chờ thì giọng trễ dần so với video
 * (trước đây tới 15–30 giây). Ở đây giọng đọc giữ trễ có giới hạn:
 * - bản dịch dài được tách theo câu/vế để có thể bỏ bớt từng phần nhỏ;
 * - càng nhiều chữ chờ (hoặc chữ chờ càng lâu) thì đọc càng nhanh, tối đa MAX_RATE;
 * - phần chờ quá lâu thì bỏ qua (vẫn hiện trên phụ đề), xem speechQueue.js.
 */
import { createSpeechQueue } from './speechQueue';
import { supportsSpeech, pickVoice } from '@/components/video/voices';

export { supportsSpeech };

const SPEECH_LANG = {
  vi: 'vi-VN', en: 'en-US', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja-JP', ko: 'ko-KR',
  fr: 'fr-FR', de: 'de-DE', es: 'es-ES', ru: 'ru-RU', th: 'th-TH', id: 'id-ID', lo: 'lo-LA',
  km: 'km-KH', 'pt-BR': 'pt-BR', it: 'it-IT', ar: 'ar-SA', hi: 'hi-IN',
};

/** Mã giọng đọc (vi-VN, ja-JP…) của ngôn ngữ đích Cabin. */
export const cabinSpeechLang = (targetLang) => SPEECH_LANG[targetLang] || targetLang || 'en-US';

/**
 * @param onLag (ms) => void: báo độ trễ của mỗi phần khi giọng bắt đầu đọc (từ lúc bản dịch về tới lúc đọc)
 */
export function createSpeechPlayer({ targetLang, enabled = true, onLag } = {}) {
  const synth = supportsSpeech() ? window.speechSynthesis : null;
  const lang = cabinSpeechLang(targetLang);
  const queue = createSpeechQueue();
  let isEnabled = !!enabled;
  let current = null; // giữ tham chiếu: Chrome bỏ sự kiện end nếu utterance bị thu gom

  function next() {
    if (!synth || !isEnabled || current) return;
    const voice = pickVoice(lang);
    // Máy không có giọng của ngôn ngữ đích: trình duyệt sẽ đọc bằng giọng mặc định (thường tiếng Anh). Bỏ cả hàng chờ.
    if (!voice && synth.getVoices().length) { queue.clear(); return; }
    const item = queue.take(Date.now());
    if (!item) return;
    const receivedAt = Date.now() - item.lag;
    const utterance = new SpeechSynthesisUtterance(item.text);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || lang;
    utterance.rate = item.rate;
    const done = () => {
      if (current !== utterance) return;
      current = null;
      next();
    };
    utterance.onend = done;
    utterance.onerror = done;
    // Độ trễ tính tới lúc giọng thực sự bắt đầu đọc.
    utterance.onstart = () => {
      if (current !== utterance) return;
      try { onLag?.(Date.now() - receivedAt); } catch {}
    };
    current = utterance;
    try { synth.speak(utterance); } catch { setTimeout(done, 0); }
  }

  function speak(text) {
    if (!synth || !isEnabled) return;
    queue.push(text, Date.now());
    next();
  }

  function clear() {
    queue.clear();
    current = null;
    try { synth?.cancel(); } catch {}
  }

  function setEnabled(value) {
    isEnabled = !!value;
    if (!isEnabled) clear();
  }

  return { speak, clear, setEnabled, close: clear };
}

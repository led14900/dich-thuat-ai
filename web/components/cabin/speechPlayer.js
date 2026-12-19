'use client';
/**
 * Đọc bản dịch bằng giọng có sẵn của trình duyệt (speechSynthesis), dùng cho phụ đề trực tiếp
 * của âm thanh tab: không tốn thêm credit và không phải chờ máy chủ tạo giọng.
 *
 * Bản dịch tiếng Việt thường dài hơn lời gốc, nên đọc theo hàng chờ thì giọng trễ dần so với video
 * (trước đây tới 15–30 giây). Ở đây giọng đọc giữ trễ có giới hạn:
 * - bản dịch dài được tách theo câu/vế để có thể bỏ bớt từng phần nhỏ;
 * - càng nhiều chữ chờ (hoặc chữ chờ càng lâu) thì đọc càng nhanh, tối đa MAX_RATE;
 * - phần chờ quá MAX_LAG thì bỏ qua (vẫn hiện trên phụ đề), luôn giữ phần mới nhất.
 */
import { createSpeechQueue } from './speechQueue';

const SPEECH_LANG = {
  vi: 'vi-VN', en: 'en-US', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja-JP', ko: 'ko-KR',
  fr: 'fr-FR', de: 'de-DE', es: 'es-ES', ru: 'ru-RU', th: 'th-TH', id: 'id-ID', lo: 'lo-LA',
  km: 'km-KH', 'pt-BR': 'pt-BR', it: 'it-IT', ar: 'ar-SA', hi: 'hi-IN',
};

export function supportsSpeech() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/**
 * @param onLag (ms) => void: báo độ trễ của mỗi phần lúc bắt đầu đọc (từ lúc bản dịch về tới lúc đọc)
 */
export function createSpeechPlayer({ targetLang, enabled = true, onLag } = {}) {
  const synth = supportsSpeech() ? window.speechSynthesis : null;
  const lang = SPEECH_LANG[targetLang] || targetLang || 'en-US';
  const primary = lang.split('-')[0].toLowerCase();
  const queue = createSpeechQueue();
  let isEnabled = !!enabled;
  let current = null; // giữ tham chiếu: Chrome bỏ sự kiện end nếu utterance bị thu gom

  function pickVoice() {
    const voices = synth.getVoices();
    const tag = (v) => String(v.lang || '').replace('_', '-').toLowerCase();
    return voices.find((v) => tag(v) === lang.toLowerCase())
      || voices.find((v) => tag(v).split('-')[0] === primary)
      || null;
  }

  function next() {
    if (!synth || !isEnabled || current) return;
    const item = queue.take(Date.now());
    if (!item) return;
    const utterance = new SpeechSynthesisUtterance(item.text);
    const voice = pickVoice();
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
    current = utterance;
    try { onLag?.(item.lag); } catch {}
    try { synth.speak(utterance); } catch { current = null; }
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

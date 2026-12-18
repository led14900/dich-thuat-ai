'use client';
/**
 * Đọc bản dịch bằng giọng có sẵn của trình duyệt (speechSynthesis), dùng cho phụ đề trực tiếp
 * của âm thanh tab: không tốn thêm credit và không phải chờ máy chủ tạo giọng.
 * Lời nói liền mạch ra nhanh hơn tốc độ đọc, nên chỉ giữ hai đoạn mới nhất chờ đọc và đọc nhanh
 * hơn khi còn đoạn chờ: giọng đọc bỏ bớt đoạn cũ chứ không trễ dần so với video.
 */
const SPEECH_LANG = {
  vi: 'vi-VN', en: 'en-US', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja-JP', ko: 'ko-KR',
  fr: 'fr-FR', de: 'de-DE', es: 'es-ES', ru: 'ru-RU', th: 'th-TH', id: 'id-ID', lo: 'lo-LA',
  km: 'km-KH', 'pt-BR': 'pt-BR', it: 'it-IT', ar: 'ar-SA', hi: 'hi-IN',
};
const MAX_WAITING = 2;

export function supportsSpeech() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

export function createSpeechPlayer({ targetLang, enabled = true } = {}) {
  const synth = supportsSpeech() ? window.speechSynthesis : null;
  const lang = SPEECH_LANG[targetLang] || targetLang || 'en-US';
  const primary = lang.split('-')[0].toLowerCase();
  const waiting = [];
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
    if (!synth || !isEnabled || current || !waiting.length) return;
    const utterance = new SpeechSynthesisUtterance(waiting.shift());
    const voice = pickVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || lang;
    utterance.rate = waiting.length ? 1.3 : 1.1;
    const done = () => {
      if (current !== utterance) return;
      current = null;
      next();
    };
    utterance.onend = done;
    utterance.onerror = done;
    current = utterance;
    try { synth.speak(utterance); } catch { current = null; }
  }

  function speak(text) {
    const clean = String(text || '').trim();
    if (!synth || !isEnabled || !clean) return;
    waiting.push(clean);
    while (waiting.length > MAX_WAITING) waiting.shift();
    next();
  }

  function clear() {
    waiting.length = 0;
    current = null;
    try { synth?.cancel(); } catch {}
  }

  function setEnabled(value) {
    isEnabled = !!value;
    if (!isEnabled) clear();
  }

  return { speak, clear, setEnabled, close: clear };
}

const {
  CABIN_PROTOCOL_VERSION, CABIN_MODES, CABIN_SOURCES, CABIN_LANGUAGES, CABIN_MAX_AUDIO_FRAME_B64,
  S2C,
} = require('./protocol');

function validStart(m) {
  return m.v === CABIN_PROTOCOL_VERSION && CABIN_MODES.includes(m.mode) && CABIN_SOURCES.includes(m.source) &&
    CABIN_LANGUAGES.some(([code]) => code === m.target_lang) &&
    (m.echo === undefined || typeof m.echo === 'boolean') &&
    (m.voice === undefined || typeof m.voice === 'string') &&
    (m.source_lang === undefined || m.source_lang === 'auto' || CABIN_LANGUAGES.some(([code]) => code === m.source_lang)) &&
    (m.credit_micro_per_min === undefined || (Number.isSafeInteger(m.credit_micro_per_min) && m.credit_micro_per_min >= 0)) &&
    (m.pipeline === undefined || m.pipeline === 'voice' || (m.pipeline === 'subtitle' && m.source === 'tab'));
}

/** Tên tiếng Anh cho chỉ dẫn và mã giọng nói BCP-47 (chỉ những mã Live nhận). */
const TARGET = {
  vi: ['Vietnamese', 'vi-VN'], en: ['English', 'en-US'], 'zh-Hans': ['Simplified Chinese (Mandarin)', 'cmn-CN'],
  'zh-Hant': ['Traditional Chinese (Mandarin)'], ja: ['Japanese', 'ja-JP'], ko: ['Korean', 'ko-KR'],
  fr: ['French', 'fr-FR'], de: ['German', 'de-DE'], es: ['Spanish', 'es-ES'], ru: ['Russian', 'ru-RU'],
  th: ['Thai', 'th-TH'], id: ['Indonesian', 'id-ID'], lo: ['Lao'], km: ['Khmer'],
  'pt-BR': ['Brazilian Portuguese', 'pt-BR'], it: ['Italian', 'it-IT'], ar: ['Arabic'], hi: ['Hindi', 'hi-IN'],
};

function interpreter(language, echo, simultaneous) {
  return [
    simultaneous
      ? `You are a professional simultaneous interpreter. Translate everything you hear into ${language}, phrase by phrase, keeping pace with the speaker.`
      : `You are a professional consecutive interpreter. Translate everything you hear into ${language}.`,
    simultaneous
      ? 'Start translating as soon as you have a meaningful phrase and keep going while the speaker continues. Speak briskly and keep wording short so you never fall behind; condense filler but keep every fact.'
      : 'Wait until the speaker finishes a sentence, then speak only its translation, naturally and completely.',
    'Never answer questions, give opinions, add explanations or talk to the speaker: you only translate.',
    'Ignore music, background noise and silence.',
    echo ? `If the speaker already speaks ${language}, repeat the sentence as it is.`
      : `If the speaker already speaks ${language}, stay silent.`,
    'Keep names, numbers and technical terms accurate.',
  ].join(' ');
}

// Phiên dài: nhà cung cấp tự rút gọn ngữ cảnh khi gần đầy, phiên không bị ngắt giữa chừng.
const COMPRESSION = { context_window_compression: { trigger_tokens: 104857, target_tokens: 52428 } };

// Dựng mới hoàn toàn; không chuyển model, chỉ dẫn, glossary hay trường lạ của trình duyệt.
// Micro: dịch theo câu (người nói dừng 0,6 giây thì dịch).
// Âm thanh tab khi quản trị chọn kiểu giọng đọc (mặc định là phụ đề trực tiếp, xem makeTranscribeSetup):
// dịch đồng thời bằng cùng model hội thoại,
// chốt cụm sau 0,3 giây ngắt nghỉ và không để tiếng mới cắt ngang bản dịch đang đọc.
function makeSetup(m, model, { voices, languages, thinking }) {
  // Trả [setup, dự phòng] như makeTranscribeSetup: model nào không nhận nén ngữ cảnh thì chạy bản dự phòng.
  if (!languages.some(([code]) => code === m.target_lang)) return null;
  const [language, speech] = TARGET[m.target_lang] ?? [];
  if (!language) return null;
  const tab = m.source === 'tab';
  const setup = {
    type: 'setup', model, input_modalities: ['audio'], output_modalities: ['audio'],
    system_instruction: interpreter(language, m.echo === true, tab),
    automatic_activity_detection: tab
      ? { silence_duration_ms: 300, end_of_speech_sensitivity: 1 }
      : { silence_duration_ms: 600 },
    session_resumption: true,
  };
  if (tab) setup.activity_handling = 'NO_INTERRUPTION';
  // Model song công (duplex) tự nghe và nói liên tục: Google từ chối mọi cài đặt VAD.
  if (/duplex/i.test(model)) {
    delete setup.automatic_activity_detection;
    delete setup.activity_handling;
  }
  if (speech) setup.language_code = speech;
  if (thinking) setup.thinking_level = thinking;
  if (m.voice && voices.length) {
    if (!voices.includes(m.voice)) return null;
    setup.voice = m.voice;
  }
  return [{ ...setup, ...COMPRESSION }, setup];
}

/**
 * Âm thanh tab kiểu phụ đề trực tiếp: model chép lời trả chữ gốc (bản tạm liên tục, bản cuối khi
 * ngắt nghỉ); relay tự dịch từng đoạn bằng model chữ. Cũng dựng mới hoàn toàn như makeSetup.
 * Trả [setup, dự phòng]: bản dự phòng bỏ các trường tuỳ chọn, dùng khi nhà cung cấp từ chối setup đầu.
 */
function makeTranscribeSetup(m, model) {
  if (!TARGET[m.target_lang]) return null;
  const base = {
    type: 'setup', model, input_modalities: ['audio'], output_modalities: ['text'],
    automatic_activity_detection: { silence_duration_ms: 600 },
    interim_transcript_timestamp_enabled: true,
    session_resumption: true,
  };
  const setup = { ...base, ...COMPRESSION };
  // Biết trước ngôn ngữ người nói thì chép đúng hơn; "auto" để máy tự nhận.
  if (m.source_lang && m.source_lang !== 'auto') {
    setup.transcription = { language_codes: [m.source_lang.split('-')[0]] };
  }
  return [setup, base];
}

/** Kích thước thật dùng để chặn quá 5 giây PCM16 khi nối lại. */
function audioBytes(data) {
  if (typeof data !== 'string' || !data.length || data.length > CABIN_MAX_AUDIO_FRAME_B64 ||
      data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return 0;
  const bytes = Buffer.byteLength(data, 'base64');
  return bytes % 2 ? 0 : bytes;
}

// Chữ Hán/Kana không cách nhau bằng dấu cách.
const NO_SPACE = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/u;
const SENTENCE_END = /[.!?。！？…]["'”’)\]]*\s*$/u;
const MAX_SEG = 280;

// Mẩu bắt đầu bằng dấu câu đóng, hoặc mẩu trước kết thúc bằng dấu mở: dính liền, không chèn dấu cách.
const CLOSING = /^[,.;:!?…)\]}”’%]/u;
const OPENING = /[(\[{“‘]$/u;

function join(a, b) {
  if (!a || !b || /\s$/.test(a) || /^\s/.test(b)) return a + b;
  if (NO_SPACE.test(a.at(-1)) || NO_SPACE.test(b[0])) return a + b;
  if (CLOSING.test(b) || OPENING.test(a)) return a + b;
  return `${a} ${b}`;
}

function transcripts(send) {
  // Ghép lời gốc và lời dịch thành từng cặp cùng số seg để người xem biết câu dịch nào của đoạn nào.
  // - Lời gốc dồn vào cặp đang chờ (pair) cho tới khi model bắt đầu đọc bản dịch: lúc đó đoạn gốc
  //   được chốt và bản dịch nhận cùng số; lời gốc nghe tiếp sau đó thuộc cặp kế tiếp.
  // - Model hội thoại gửi lời dịch thành nhiều mẩu ngắn, mẩu nào cũng có finished: gộp thành câu,
  //   chốt khi gặp dấu kết câu, câu quá dài hoặc hết lượt (turn_complete).
  // Mỗi luồng (stream) có thể gửi chữ cộng dồn hoặc từng mẩu; finished kết thúc luồng.
  let pair = 1;
  const tracks = {
    [S2C.SOURCE]: { seg: 1, base: '', raw: '', cut: 0, cumulative: false },
    [S2C.TRANSLATED]: { seg: 0, base: '', raw: '', cut: 0, cumulative: false },
  };

  function read(track, text, finished) {
    if (text) {
      track.cumulative = Boolean(track.raw) && text.startsWith(track.raw);
      track.raw = track.cumulative ? text : track.raw + text;
    }
    const current = join(track.base, track.raw.slice(track.cut).replace(/^\s+/, '')).trim();
    if (finished === true) {
      track.base = current;
      track.raw = '';
      track.cut = 0;
      track.cumulative = false;
    }
    return current;
  }

  function commit(type) {
    const track = tracks[type];
    const current = read(track, '', false);
    if (current) send({ type, seg: track.seg, text: current, final: true });
    track.base = '';
    // Luồng cộng dồn sẽ gửi lại cả phần đã chốt: bỏ qua nó. Luồng từng mẩu thì bắt đầu lại.
    if (track.cumulative) track.cut = track.raw.length;
    else track.raw = '';
    return Boolean(current);
  }

  function source({ text = '', finished = false } = {}) {
    const track = tracks[S2C.SOURCE];
    if (typeof text !== 'string') return;
    track.seg = pair;
    const current = read(track, text, finished);
    if (current && text) send({ type: S2C.SOURCE, seg: pair, text: current, final: false });
  }

  function translated({ text = '', finished = false } = {}) {
    const track = tracks[S2C.TRANSLATED];
    if (typeof text !== 'string') return;
    if (!track.seg) {
      // Luồng cộng dồn có thể gửi lại trọn câu đã chốt: chỉ phần chữ mới mới mở một cặp mới.
      const fresh = track.raw && text.startsWith(track.raw) ? text.slice(track.cut) : text;
      if (!fresh.trim()) {
        if (finished === true) {
          track.raw = '';
          track.cut = 0;
          track.cumulative = false;
        }
        return;
      }
      // Bắt đầu đọc một bản dịch mới: chốt đoạn gốc đang chờ vào cùng cặp.
      tracks[S2C.SOURCE].seg = pair;
      commit(S2C.SOURCE);
      track.seg = pair++;
    }
    if (!track.seg) return;
    const current = read(track, text, finished);
    if (!current) return;
    if (SENTENCE_END.test(current) || current.length > MAX_SEG) {
      commit(S2C.TRANSLATED);
      track.seg = 0;
    } else if (text) {
      send({ type: S2C.TRANSLATED, seg: track.seg, text: current, final: false });
    }
  }

  // Hết lượt: chốt bản dịch đang đọc. end = true (hết phiên) thì chốt cả lời gốc còn chờ.
  function flush(end = false) {
    const track = tracks[S2C.TRANSLATED];
    if (track.seg) commit(S2C.TRANSLATED);
    track.seg = 0;
    if (end) {
      tracks[S2C.SOURCE].seg = pair;
      if (commit(S2C.SOURCE)) pair++;
    }
  }

  function receive(m) {
    switch (m.type) {
      case 'input_transcription': return source(m.transcription);
      case 'output_transcription': return translated(m.transcription);
      case 'media':
        if (typeof m.data === 'string') send({ type: S2C.AUDIO, data: m.data });
        return;
      case 'interrupted':
        send({ type: S2C.INTERRUPTED });
        return flush();
      case 'turn_complete': return flush();
    }
  }

  return { receive, flush: () => flush(true) };
}

module.exports = { validStart, makeSetup, makeTranscribeSetup, audioBytes, transcripts, TARGET };

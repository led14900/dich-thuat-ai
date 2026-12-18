const {
  CABIN_PROTOCOL_VERSION, CABIN_MODES, CABIN_SOURCES, CABIN_LANGUAGES, CABIN_MAX_AUDIO_FRAME_B64,
  S2C,
} = require('./protocol');

function validStart(m) {
  return m.v === CABIN_PROTOCOL_VERSION && CABIN_MODES.includes(m.mode) && CABIN_SOURCES.includes(m.source) &&
    CABIN_LANGUAGES.some(([code]) => code === m.target_lang) &&
    (m.echo === undefined || typeof m.echo === 'boolean') &&
    (m.voice === undefined || typeof m.voice === 'string');
}

// Dựng mới hoàn toàn; không chuyển model, chỉ dẫn, glossary hay trường lạ của trình duyệt.
function makeSetup(m, model, { voices, languages }) {
  if (!languages.some(([code]) => code === m.target_lang)) return null;
  const setup = {
    type: 'setup', model, input_modalities: ['audio'], output_modalities: ['audio'],
    translation: { target_language_code: m.target_lang, echo_target_language: m.echo === true },
    session_resumption: true,
  };
  if (m.voice && voices.length) {
    if (!voices.includes(m.voice)) return null;
    setup.voice = m.voice;
  }
  return setup;
}

/** Kích thước thật dùng để chặn quá 5 giây PCM16 khi nối lại. */
function audioBytes(data) {
  if (typeof data !== 'string' || !data.length || data.length > CABIN_MAX_AUDIO_FRAME_B64 ||
      data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return 0;
  const bytes = Buffer.byteLength(data, 'base64');
  return bytes % 2 ? 0 : bytes;
}

function transcripts(send) {
  // Hai luồng kết thúc đoạn độc lập; chỉ giữ đoạn chưa chốt trong bộ nhớ.
  const tracks = {
    [S2C.SOURCE]: { seg: 1, text: '' },
    [S2C.TRANSLATED]: { seg: 1, text: '' },
  };

  function update(type, { text = '', finished = false } = {}) {
    const track = tracks[type];
    if (typeof text !== 'string' || (!text && !finished)) return;
    track.text = text.startsWith(track.text) ? text : track.text + text;
    if (!track.text) return;
    const final = finished === true;
    send({ type, seg: track.seg, text: track.text, final });
    if (final) {
      track.text = '';
      track.seg++;
    }
  }

  function flush() {
    for (const type of Object.keys(tracks)) update(type, { finished: true });
  }

  function receive(m) {
    switch (m.type) {
      case 'input_transcription': return update(S2C.SOURCE, m.transcription);
      case 'output_transcription': return update(S2C.TRANSLATED, m.transcription);
      case 'media':
        if (typeof m.data === 'string') send({ type: S2C.AUDIO, data: m.data });
        return;
      case 'interrupted':
        send({ type: S2C.INTERRUPTED });
        return flush();
      case 'turn_complete': return flush();
    }
  }

  return { receive, flush };
}

module.exports = { validStart, makeSetup, audioBytes, transcripts };

/**
 * video.js — Lồng tiếng video (docs/video/THIET-KE.md), phần dùng chung cho route web và worker.
 *
 *  - Kiểm link (chỉ YouTube; Netflix và dịch vụ có DRM bị từ chối), đọc thông tin video bằng yt-dlp, ffprobe.
 *  - Báo giá theo độ dài, tạo job (jobs.kind = 'video' + video_jobs), dữ liệu trả cho giao diện.
 *  - Cắt câu phụ đề từ mốc thời gian từng từ, đọc phụ đề YouTube (json3/vtt).
 *  - Nhận file tải lên theo luồng (không đọc cả 500 MB vào RAM), trả file có Range, ack xoá kết quả.
 *
 * Không ghi lời nói, phụ đề hay bản dịch vào log.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { once } = require('events');
const { Readable } = require('stream');
const { getDb, tx, jobDir, getSetting, DATA_DIR } = require('./db');
const { getModel, costMicro, reservedMicro } = require('./billing');
const { LANGUAGES, UserError, MAX_ACTIVE_JOBS } = require('./ingest');

const LANG_SET = new Set(LANGUAGES.map(l => l[0]));
// Tên ngôn ngữ (dùng chung danh sách với tài liệu) ⇄ mã ISO cho API chép lời và phụ đề YouTube.
const LANG_CODES = {
  Vietnamese: 'vi', English: 'en', 'Chinese (Simplified)': 'zh', 'Chinese (Traditional)': 'zh-Hant', Japanese: 'ja',
  Korean: 'ko', French: 'fr', German: 'de', Spanish: 'es', Russian: 'ru', Thai: 'th', Indonesian: 'id', Lao: 'lo',
  Khmer: 'km', Portuguese: 'pt', Italian: 'it', Arabic: 'ar', Hindi: 'hi',
};
const CODE_NAMES = Object.fromEntries(Object.entries(LANG_CODES).map(([n, c]) => [c.toLowerCase(), n]));

// 'vieneu': giọng Việt đọc bằng VieNeu-TTS chạy trên máy chủ (lưu thành voice 'ai' + tts_engine 'vieneu').
const VOICES = ['none', 'browser', 'ai', 'vieneu'];
/** Giọng mẫu VieNeu v3 Turbo (tên đúng như API VieNeu trả về). */
const VIENEU_VOICES = ['Hải Đăng', 'Mai Anh', 'Thiện Minh', 'Trúc Ly', 'Quang Sơn', 'Ngọc Trân', 'Thùy Dung', 'Ngọc Huyền', 'Thiền Tâm Đức', 'Adam bựa'];
const MEDIA_EXT = ['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi', '.mp3', '.m4a', '.wav', '.ogg', '.oga', '.flac', '.aac', '.opus'];

/** Lỗi có mã HTTP riêng (402 thiếu credit, 413 file lớn, 429 quá nhiều job). Route trả đúng mã. */
class VideoError extends UserError {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const BLOCKED_MSG = 'Netflix và các dịch vụ có khoá bản quyền (DRM) không hỗ trợ tải âm thanh. '
  + 'Bạn hãy dùng Dịch Cabin, chọn nguồn âm thanh tab, để nghe dịch trực tiếp.';

// ── Link ─────────────────────────────────────────────────────────────────

/** Link YouTube → { videoId, url } (url chuẩn hoá). Link khác thì ném lỗi tiếng Việt. */
function parseVideoUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new VideoError('Hãy dán link YouTube hoặc chọn file video.');
  let u;
  try { u = new URL(/^[a-z][\w+.-]*:\/\//i.test(s) ? s : `https://${s}`); } catch { throw new VideoError('Link không hợp lệ.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new VideoError('Link không hợp lệ.');
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '');
  if (/(^|\.)(netflix\.com|disneyplus\.com|primevideo\.com|amazon\.[a-z.]+|hbomax\.com|max\.com|hulu\.com|apple\.com|fptplay\.vn|vieon\.vn|galaxyplay\.vn|tv360\.vn|mytv\.com\.vn|iq\.com|wetv\.vip)$/.test(host)) {
    throw new VideoError(BLOCKED_MSG);
  }
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/);
      if (m) id = m[1];
    }
  } else {
    throw new VideoError('Hiện chỉ hỗ trợ link YouTube. Video ở nơi khác, bạn hãy tải file lên.');
  }
  if (!id || !/^[\w-]{11}$/.test(id)) throw new VideoError('Không nhận ra video trong link YouTube này. Hãy mở video rồi chép lại link.');
  return { videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
}

// ── Công cụ ngoài: yt-dlp, ffprobe ────────────────────────────────────────

const ytdlpBin = () => process.env.YTDLP_BIN || 'yt-dlp';
// Tham số thêm cho mọi lần gọi yt-dlp (VD "--js-runtimes node" hay proxy riêng). Tách theo dấu cách.
const ytdlpExtra = () => String(process.env.YTDLP_EXTRA_ARGS ?? '').split(/\s+/).filter(Boolean);

function run(bin, args, { timeout = 60_000, signal, maxBuffer = 64 * 1024 * 1024, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, signal, maxBuffer, encoding: 'utf8', env: env ? { ...process.env, ...env } : undefined }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; return reject(err); }
      resolve({ stdout, stderr });
    });
  });
}

/** Lỗi yt-dlp → câu tiếng Việt cho khách. Lỗi thô chỉ vào log máy chủ. */
function youtubeError(err) {
  if (err?.code === 'ENOENT') {
    console.error('[video] không tìm thấy yt-dlp (đặt YTDLP_BIN hoặc cài vào PATH)');
    return new VideoError('Máy chủ chưa sẵn sàng tải video YouTube. Bạn hãy tải file video lên.', 503);
  }
  if (err?.name === 'AbortError') return err;
  // err.message của execFile chứa cả câu lệnh (có thể có proxy kèm mật khẩu trong YTDLP_EXTRA_ARGS): chỉ ghi stderr.
  const m = String(err?.stderr || '');
  console.warn('[video] yt-dlp lỗi:', m ? m.slice(-500).replace(/\b[a-z][\w+.-]*:\/\/[^\s@/]+@/gi, '***@') : `mã ${err?.code ?? '?'}${err?.killed ? ' (quá giờ)' : ''}`);
  const tail = ' Bạn có thể tải file video lên thay cho link.';
  if (/private video|members[- ]only|join this channel/i.test(m)) return new VideoError('Video này ở chế độ riêng tư hoặc chỉ dành cho hội viên.' + tail);
  if (/\bage\b|age[- ]restrict|inappropriate|confirm your age/i.test(m)) return new VideoError('Video giới hạn độ tuổi, YouTube yêu cầu đăng nhập.' + tail);
  if (/not a bot|sign in|429|too many requests|403|forbidden|blocked/i.test(m)) return new VideoError('YouTube đang chặn máy chủ tải video này.' + tail);
  if (/drm/i.test(m)) return new VideoError('Video có khoá bản quyền (DRM), không tải được âm thanh.' + tail);
  if (/unavailable|not available|removed|does not exist|copyright|country/i.test(m)) return new VideoError('Video không xem được (đã xoá, bị chặn ở khu vực máy chủ hoặc không tồn tại).' + tail);
  if (err?.killed) return new VideoError('YouTube phản hồi quá chậm.' + tail);
  return new VideoError('Không lấy được video từ YouTube.' + tail);
}

const probeCache = new Map();   // videoId → { at, info } (chỉ giữ trường cần dùng)
const probing = new Map();      // videoId → Promise: nhiều lần hỏi cùng video chỉ chạy một yt-dlp
const PROBE_MAX = 3;            // số yt-dlp đọc thông tin chạy cùng lúc trên cả máy chủ
let probeRunning = 0;
const probeWaiters = [];
async function probeSlot() {
  if (probeRunning >= PROBE_MAX) {
    if (probeWaiters.length >= 50) throw new VideoError('Máy chủ đang bận đọc video. Bạn thử lại sau ít phút.', 503);
    await new Promise(r => probeWaiters.push(r));
  }
  probeRunning++;
}
function probeRelease() { probeRunning--; probeWaiters.shift()?.(); }

/** Thông tin video YouTube (tiêu đề, độ dài, phụ đề). Nhớ 10 phút: báo giá rồi tạo job không gọi YouTube hai lần. */
async function probeYouTube(videoId, { signal, fresh = false } = {}) {
  const hit = probeCache.get(videoId);
  if (!fresh && hit && Date.now() - hit.at < 600_000) return hit.info;
  if (!fresh && probing.has(videoId)) return probing.get(videoId);
  const p = (async () => {
    await probeSlot();
    let out;
    try {
      out = await run(ytdlpBin(), [...ytdlpExtra(), '-J', '--no-playlist', '--skip-download', '--no-warnings',
        `https://www.youtube.com/watch?v=${videoId}`], { timeout: 90_000, signal });
    } catch (e) { throw youtubeError(e); } finally { probeRelease(); }
    let raw;
    try { raw = JSON.parse(out.stdout); } catch { throw new VideoError('Không đọc được thông tin video YouTube.'); }
    // JSON đầy đủ của yt-dlp có thể vài trăm KB: chỉ giữ phần cần.
    const info = {
      title: raw.title, duration: raw.duration, is_live: raw.is_live, live_status: raw.live_status, language: raw.language,
      subtitles: Object.fromEntries(Object.entries(raw.subtitles || {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(() => 1) : []])),
    };
    if (probeCache.size > 500) probeCache.clear();
    probeCache.set(videoId, { at: Date.now(), info });
    return info;
  })();
  if (fresh) return p; // worker hỏi lại kèm signal riêng: không cho người khác dùng chung
  probing.set(videoId, p);
  try { return await p; } finally { probing.delete(videoId); }
}

/** Ngôn ngữ phụ đề do người làm (không phải tự động) khớp ngôn ngữ nguồn, hoặc null. */
function pickCaptionLang(info, sourceCode) {
  const subs = info?.subtitles || {};
  const keys = Object.keys(subs).filter(k => k !== 'live_chat' && Array.isArray(subs[k]) && subs[k].length);
  if (!keys.length) return null;
  const want = (sourceCode && sourceCode !== 'auto' ? sourceCode : info?.language || '').toLowerCase();
  if (!want) return null;
  const base = want.split('-')[0];
  return keys.find(k => k.toLowerCase() === want) || keys.find(k => k.toLowerCase().split('-')[0] === base) || null;
}

/**
 * Đặt ngay trước -i khi mở file khách gửi (hoặc tải từ YouTube). Chỉ nhận định dạng chứa dữ liệu của chính nó:
 * manifest (DASH, HLS, concat…) đổi đuôi thành .mp4 sẽ bắt ffmpeg mở file khác trên máy chủ hay địa chỉ mạng.
 */
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,ogg,flac,aac'];

/** ffprobe: độ dài (giây), có hình / có tiếng không. File hỏng hoặc không phải media thì null. */
async function probeMedia(file, { signal } = {}) {
  try {
    const { stdout } = await run('ffprobe', [...SAFE_INPUT, '-v', 'error', '-show_entries', 'format=duration:stream=codec_type:stream_disposition=attached_pic',
      '-of', 'json', file], { timeout: 60_000, signal });
    const j = JSON.parse(stdout);
    // Ảnh bìa trong MP3/M4A/FLAC là stream video "attached_pic": không tính là có hình.
    const types = (j.streams || []).filter(s => !s.disposition?.attached_pic).map(s => s.codec_type);
    const duration = Number(j.format?.duration);
    return { duration: Number.isFinite(duration) ? duration : 0, hasVideo: types.includes('video'), hasAudio: types.includes('audio') };
  } catch (e) {
    if (e.code === 'ENOENT') throw e; // thiếu ffprobe: lỗi máy chủ
    if (e.name === 'AbortError') throw e;
    return null;
  }
}

// ── Cài đặt, giá ──────────────────────────────────────────────────────────

function num(key, def) {
  const v = getSetting(key);
  if (v === null || v === undefined || String(v).trim() === '') return def;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

function videoSettings() {
  return {
    maxMinutes: Math.max(1, num('video_max_minutes', 120)),
    maxUploadMb: Math.max(1, num('video_max_upload_mb', 500)),
    partSeconds: Math.min(600, Math.max(60, Math.round(num('video_part_seconds', 300)))),
    textModel: getSetting('video_text_model') || 'google/gemini-3.5-flash-lite',
    transcribeModel: getSetting('video_transcribe_model') || 'google/gemini-transcribe-1',
    ttsModel: getSetting('video_tts_model') || 'google/gemini-3.8-flash-tts',
  };
}

// ── Tách nhạc nền (Demucs) ───────────────────────────────────────────────
// Image Docker cài sẵn lệnh demucs (Dockerfile, WITH_DEMUCS=1). Chạy ngoài Docker: VIDEO_DEMUCS_BIN trỏ tới lệnh demucs.
let demucsCache = { at: 0, bin: null };
function demucsBin() {
  if (Date.now() - demucsCache.at < 60_000) return demucsCache.bin;
  let bin = null;
  const want = process.env.VIDEO_DEMUCS_BIN || 'demucs';
  const candidates = want.includes('/') ? [want]
    : String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(d => path.join(d, want));
  for (const c of candidates) {
    try { if (!fs.statSync(c).isFile()) continue; fs.accessSync(c, fs.constants.X_OK); bin = c; break; } catch { /* thử thư mục khác */ }
  }
  demucsCache = { at: Date.now(), bin };
  return bin;
}
/** Khách được chọn "Tách nhạc nền": admin bật và máy chủ có Demucs. */
const separationAvailable = () => getSetting('video_separation') !== '0' && !!demucsBin();

// ── Giọng Việt VieNeu-TTS ────────────────────────────────────────────────
// Một dịch vụ VieNeu (API kiểu OpenAI: POST /v1/audio/speech) chạy trên máy chủ, dùng chung cho mọi ứng dụng.
// VIENEU_URL, ví dụ http://host.docker.internal:8000/v1 (VieNeu chạy trên máy Windows, ngoài Docker).
const vieneuUrl = () => String(process.env.VIENEU_URL || '').trim().replace(/\/+$/, '');
const vieneuAvailable = () => getSetting('video_vieneu') !== '0' && /^https?:\/\//.test(vieneuUrl());
/** Clone giọng từ đoạn ghi âm của chính người dùng (giọng mẫu chỉ giữ tới khi job xong). */
const cloneAvailable = () => vieneuAvailable() && getSetting('video_vieneu_clone') !== '0';
/** ai_voice của job dùng giọng clone. */
const CLONE = 'clone';

/** Giá chốt vào job lúc tạo (USD / 1M token), như job tài liệu: admin đổi giá giữa chừng không ảnh hưởng job đang chạy. */
function currentPrices() {
  const s = videoSettings();
  const m = getModel(s.textModel);
  if (!m || !(m.input_price_per_m > 0) || !(m.output_price_per_m > 0)) {
    console.error(`[video] model dịch ${s.textModel} chưa có trong bảng models hoặc chưa có giá`);
    throw new VideoError('Tính năng lồng tiếng video đang tạm dừng. Vui lòng thử lại sau.', 503);
  }
  return {
    textModel: s.textModel, transcribeModel: s.transcribeModel, ttsModel: s.ttsModel,
    text: { in: m.input_price_per_m, out: m.output_price_per_m },
    transcribe: { in: num('video_transcribe_input_price_per_m', 2.5), out: num('video_transcribe_output_price_per_m', 15) },
    tts: { in: num('video_tts_input_price_per_m', 0.5), out: num('video_tts_output_price_per_m', 10) },
    audioTokensPerSec: num('video_audio_tokens_per_sec', 25),
    markup: num('video_markup', 1) || 1,
  };
}

/**
 * Tiền một phần từ usage thật (token). Áp hệ số markup rồi làm tròn lên micro.
 * usage: { transcribeIn, transcribeOut, textIn, textOut, ttsIn, ttsOut }
 */
function usageCost(usage, prices) {
  const raw = costMicro(usage.transcribeIn, usage.transcribeOut, prices.transcribe.in, prices.transcribe.out)
    + costMicro(usage.textIn, usage.textOut, prices.text.in, prices.text.out)
    + costMicro(usage.ttsIn, usage.ttsOut, prices.tts.in, prices.tts.out);
  return Math.ceil(Number((raw * (prices.markup || 1)).toPrecision(12)));
}

// Mức trung bình mỗi giây video (đo trên lời nói thường): chép lời ~4 token chữ/giây; dịch gồm prompt, ngữ cảnh,
// đánh số ~12 token vào và ~6 token ra; giọng AI đọc ~85% thời lượng.
const EST = { transcribeOut: 4, textIn: 12, textOut: 6, ttsIn: 6, speechRatio: 0.85, respellIn: 6, respellOut: 4 };

function estimateVideoMicro({ durationSec, voice, useCaptions = false, prices = currentPrices() }) {
  const d = Math.max(1, Number(durationSec) || 0);
  const aps = prices.audioTokensPerSec;
  return usageCost({
    transcribeIn: useCaptions ? 0 : Math.ceil(d * aps),
    transcribeOut: useCaptions ? 0 : Math.ceil(d * EST.transcribeOut),
    // VieNeu: tính tiền giọng như Giọng AI, cộng một lượt model dịch phiên âm từ tiếng Anh cho giọng đọc.
    textIn: Math.ceil(d * (EST.textIn + (voice === 'vieneu' ? EST.respellIn : 0))),
    textOut: Math.ceil(d * (EST.textOut + (voice === 'vieneu' ? EST.respellOut : 0))),
    ttsIn: voice === 'ai' || voice === 'vieneu' ? Math.ceil(d * EST.ttsIn) : 0,
    ttsOut: voice === 'ai' || voice === 'vieneu' ? Math.ceil(d * EST.speechRatio * aps) : 0,
  }, prices);
}

// ── Ngôn ngữ, tuỳ chọn ────────────────────────────────────────────────────

/** 'auto' | mã ('en', 'zh-Hant') | tên trong LANGUAGES → 'auto' hoặc mã. */
function normalizeSourceLang(v) {
  const s = String(v || 'auto').trim();
  if (!s || s.toLowerCase() === 'auto') return 'auto';
  if (Object.hasOwn(LANG_CODES, s)) return LANG_CODES[s];
  const k = s.toLowerCase();
  const name = Object.hasOwn(CODE_NAMES, k) ? CODE_NAMES[k] : Object.hasOwn(CODE_NAMES, k.split('-')[0]) ? CODE_NAMES[k.split('-')[0]] : null;
  if (name) return LANG_CODES[name];
  throw new VideoError('Ngôn ngữ nguồn không hợp lệ.');
}

/** Dọn danh sách cách đọc [{term, say}] (từ điển của người dùng, gợi ý của model): bỏ mục rỗng/quá dài, trùng giữ mục đầu. */
const LEXICON_MAX = 500;
/** Khoá so khớp: chữ viết tắt toàn chữ hoa (AI, CEO) phân biệt hoa thường để không đụng từ Việt (ai, có); từ khác thì không. */
const readingKey = (term) => (/\p{Lu}/u.test(term) && !/\p{Ll}/u.test(term) ? term : term.toLowerCase());
function cleanReadings(list, max = LEXICON_MAX) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    // NFC: cùng chữ gõ dạng dựng sẵn hay dấu tổ hợp vẫn là một khoá
    const term = String(x?.term ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const say = String(x?.say ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!term || !say || term.length > 60 || say.length > 120 || term === say) continue;
    const key = readingKey(term);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ term, say });
    if (out.length >= max) break;
  }
  return out;
}

function parseLexicon(v) {
  if (!v) return [];
  try { return cleanReadings(typeof v === 'string' ? JSON.parse(v) : v); } catch { return []; }
}

function validateOptions(o) {
  const sourceLang = normalizeSourceLang(o.sourceLang);
  const targetLang = String(o.targetLang || 'Vietnamese');
  if (!LANG_SET.has(targetLang)) throw new VideoError('Ngôn ngữ đích không hợp lệ.');
  if (sourceLang !== 'auto' && LANG_CODES[targetLang] === sourceLang) {
    throw new VideoError('Ngôn ngữ nguồn và ngôn ngữ đích giống nhau. Hãy chọn ngôn ngữ đích khác.');
  }
  let voice = String(o.voice || 'none');
  if (!VOICES.includes(voice)) throw new VideoError('Kiểu giọng lồng tiếng không hợp lệ.');
  let engine = null;
  // 'clone' chỉ dành cho VieNeu (giọng ghi âm của người dùng), không gửi sang Giọng AI.
  let aiVoice = /^[A-Za-z][A-Za-z-]{1,30}$/.test(String(o.aiVoice || '')) && o.aiVoice !== CLONE ? String(o.aiVoice) : 'Kore';
  if (voice === 'vieneu') {
    if (targetLang !== 'Vietnamese') throw new VideoError('Giọng Việt - VieNeu chỉ đọc tiếng Việt. Hãy chọn dịch sang tiếng Việt hoặc Giọng AI.');
    voice = 'ai';
    engine = 'vieneu';
    const want = String(o.vieneuVoice || o.aiVoice || '');
    aiVoice = want === CLONE ? CLONE : VIENEU_VOICES.includes(want) ? want : VIENEU_VOICES[0];
  }
  // Tách nhạc nền chỉ có nghĩa khi ghép giọng AI (bỏ giọng gốc, giữ nhạc).
  const separate = voice === 'ai' && ['1', 'true', 'on', true, 1].includes(o.separate);
  // VieNeu: từ điển cách đọc của người dùng (lưu ở trình duyệt, gửi kèm job) và có cho duyệt cách đọc trước khi đọc không.
  const reviewReadings = engine === 'vieneu' && ['1', 'true', 'on', true, 1].includes(o.reviewReadings);
  const lexicon = engine === 'vieneu' ? parseLexicon(o.lexicon) : [];
  return { sourceLang, targetLang, voice, engine, aiVoice, separate, reviewReadings, lexicon };
}

// ── Cắt câu phụ đề ────────────────────────────────────────────────────────

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0e7f\u0e80-\u0eff\u1780-\u17ff]/;
const SENT_END = /[.!?。！？…]["'”’)\]]*$/;
// Dấu chấm của chữ viết tắt không phải hết câu: "Dr.", "No.", "TP.", "U.S.", "J.".
const ABBR_END = /(?:^|[\s("“'])(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|No|Nos|vs|Fig|Vol|TP|TS|ThS|GS|PGS|BS|KS|(?:\p{L}\.)*\p{Lu})\.$/u;
const MIN_CUE_SEC = 0.8; // câu quá ngắn chớp mất trước khi đọc kịp: kéo dài tới đây nếu câu sau chưa bắt đầu
const CUE = { maxChars: 84, maxSec: 7, pauseSec: 0.8, commaChars: 50 };
// Chữ Hán, Kana, Hangul rộng gấp đôi chữ Latin và đọc chậm hơn trên mỗi ký tự: 2 dòng × 20.
const CUE_WIDE = { maxChars: 40, commaChars: 22 };
const WIDE = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7a3\uf900-\ufaff]/g;
/** Giới hạn độ dài câu theo loại chữ chiếm đa số trong cả đoạn (tên riêng Latin xen vào không đổi kết quả). */
function cueLimits(text, opts) {
  const letters = text.match(/\p{L}/gu)?.length || 0;
  const wide = text.match(WIDE)?.length || 0;
  return { ...CUE, ...(wide > letters / 2 ? CUE_WIDE : {}), ...opts };
}

/** Nối từ thành câu: thêm dấu cách trừ giữa hai chữ không dùng dấu cách (Hán, Nhật, Thái…) và trước dấu câu. */
function joinWord(text, word) {
  const w = String(word).replace(/\s+/g, ' ');
  if (!text) return w.trim();
  if (/^\s/.test(w)) return text + w.replace(/^\s+/, ' ');
  const a = text.slice(-1);
  const b = w[0] || '';
  if (/^[,.!?;:%)\]}、。，！？：；…]/.test(w) || (CJK.test(a) && CJK.test(b))) return text + w;
  return `${text} ${w}`;
}

/**
 * Câu phụ đề từ mốc thời gian từng từ (giây). Cắt khi: hết câu; nghỉ > 0,8 giây; dài quá 84 ký tự (2 dòng × 42;
 * chữ Trung, Nhật, Hàn: 40) hoặc quá 7 giây; dài hơn 50 ký tự (22) mà gặp dấu phẩy.
 * @returns {{start:number, end:number, text:string}[]}
 */
function buildCues(words, opts = {}) {
  const o = cueLimits((words || []).map(w => w?.word ?? w?.text ?? '').join(''), opts);
  const out = [];
  let cur = null;
  // Từ thiếu mốc kết thúc: cue tối thiểu 0,3 giây để còn hiện được.
  const push = () => { if (cur && cur.text.trim()) out.push({ start: cur.start, end: Math.max(cur.end, cur.start + 0.3), text: cur.text.trim() }); cur = null; };
  for (const w of words || []) {
    const word = String(w?.word ?? w?.text ?? '');
    const start = Number(w?.start);
    const end = Number(w?.end);
    if (!word.trim() || !Number.isFinite(start)) continue;
    const e = Number.isFinite(end) && end >= start ? end : start;
    if (cur) {
      const joined = joinWord(cur.text, word);
      if (start - cur.end > o.pauseSec || joined.length > o.maxChars || e - cur.start > o.maxSec) push();
    }
    if (!cur) cur = { start, end: e, text: '' };
    cur.text = joinWord(cur.text, word);
    cur.end = Math.max(cur.end, e);
    if ((SENT_END.test(cur.text) && !ABBR_END.test(cur.text)) || (cur.text.length >= o.commaChars && /[,，、;；]$/.test(cur.text))) push();
  }
  push();
  for (let i = 0; i < out.length - 1; i++) {
    const c = out[i];
    if (c.end - c.start < MIN_CUE_SEC) c.end = Math.max(c.end, Math.min(c.start + MIN_CUE_SEC, out[i + 1].start));
  }
  return out;
}

/** Không có mốc từng từ: cắt segment thành câu, chia thời gian theo số ký tự. */
function cuesFromSegments(segments, opts = {}) {
  const o = cueLimits((segments || []).map(s => s?.text || '').join(''), opts);
  const out = [];
  for (const s of segments || []) {
    const text = String(s?.text || '').replace(/\s+/g, ' ').trim();
    const start = Number(s?.start);
    const end = Number(s?.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    // Cắt sau dấu câu, rồi gộp lại cho tới giới hạn ký tự.
    // Chỉ cắt khi dấu câu đứng trước khoảng trắng (không vỡ "3.14", "v1.2") hoặc sau dấu câu CJK.
    const pieces = text.split(/(?<=[.!?…]["'”’)]*)\s+|(?<=[。！？])/);
    const chunks = [];
    for (const p of pieces.map(x => x.trim()).filter(Boolean)) {
      if (chunks.length && (chunks.at(-1) + ' ' + p).length <= o.maxChars && (!SENT_END.test(chunks.at(-1)) || ABBR_END.test(chunks.at(-1)))) chunks[chunks.length - 1] += ' ' + p;
      else if (p.length > o.maxChars) {
        let rest = p;
        while (rest.length > o.maxChars) {
          let cut = Math.max(rest.lastIndexOf(' ', o.maxChars), ...['、', '，', '；'].map(c => rest.lastIndexOf(c, o.maxChars - 1) + 1));
          if (cut < o.maxChars / 2) cut = o.maxChars;
          chunks.push(rest.slice(0, cut).trim());
          rest = rest.slice(cut).trim();
        }
        if (rest) chunks.push(rest);
      } else chunks.push(p);
    }
    const total = chunks.reduce((a, c) => a + c.length, 0) || 1;
    let t = start;
    for (const c of chunks) {
      const dur = (end - start) * (c.length / total);
      out.push({ start: t, end: t + dur, text: c });
      t += dur;
    }
  }
  return out;
}

/** Phụ đề YouTube json3 → cues. */
function parseJson3(text) {
  let j;
  try { j = JSON.parse(text); } catch { return []; }
  const out = [];
  for (const ev of Array.isArray(j?.events) ? j.events : []) {
    if (!Array.isArray(ev?.segs)) continue;
    const t = ev.segs.map(s => s?.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    const start = Number(ev.tStartMs) / 1000;
    const dur = Number(ev.dDurationMs) / 1000;
    if (!t || !Number.isFinite(start)) continue;
    out.push({ start, end: start + (Number.isFinite(dur) && dur > 0 ? dur : 2), text: t });
  }
  return fixOverlaps(out);
}

/** WebVTT → cues (bỏ thẻ <c>, mốc giờ trong dòng). */
function parseVtt(text) {
  const out = [];
  const ts = (s) => {
    const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
    return m ? (Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000) : NaN;
  };
  for (const block of String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(b);
    const t = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|nbsp);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', nbsp: ' ' })[k])
      .replace(/\s+/g, ' ').trim();
    if (t && Number.isFinite(start) && Number.isFinite(end)) out.push({ start, end: Math.max(end, start + 0.2), text: t });
  }
  return fixOverlaps(out);
}

/** Sắp theo thời gian, bỏ câu trùng liền nhau, cắt phần chồng lên câu sau. */
function fixOverlaps(cues) {
  cues.sort((a, b) => a.start - b.start);
  const out = [];
  for (const c of cues) {
    const prev = out.at(-1);
    if (prev && prev.text === c.text && c.start - prev.end < 0.5) { prev.end = Math.max(prev.end, c.end); continue; }
    if (prev && prev.end > c.start) prev.end = Math.max(prev.start + 0.2, c.start);
    out.push({ ...c });
  }
  return out;
}

// ── Chia phần ─────────────────────────────────────────────────────────────

/**
 * Ranh giới các phần dài ~partSec. silences: [[đầu, cuối]] chỗ im lặng (giây); có chỗ im lặng trong ±20 giây
 * quanh mốc thì cắt ở giữa chỗ đó (gần mốc nhất). Phần cuối ngắn hơn 1/4 phần thì gộp vào phần trước.
 * @returns {{n, start, end}[]}
 */
function planParts(durationSec, partSec, silences = [], window = 20) {
  const dur = Math.max(0, Number(durationSec) || 0);
  const mids = (silences || []).map(([a, b]) => (a + b) / 2).sort((a, b) => a - b);
  const cuts = [];
  let last = 0;
  while (dur - last > partSec * 1.25) {
    const target = last + partSec;
    let best = target;
    let bestDist = Infinity;
    for (const m of mids) {
      const dist = Math.abs(m - target);
      if (dist <= window && dist < bestDist && m > last + partSec / 2) { best = m; bestDist = dist; }
    }
    cuts.push(best);
    last = best;
  }
  const edges = [0, ...cuts, dur];
  return edges.slice(0, -1).map((s, n) => ({ n, start: round3(s), end: round3(edges[n + 1]) }));
}

/** Phụ đề có sẵn: cắt ở khoảng trống giữa hai câu gần mốc nhất (không cắt đôi câu). */
function cueGaps(cues) {
  const gaps = [];
  for (let i = 1; i < cues.length; i++) gaps.push([cues[i - 1].end, Math.max(cues[i - 1].end, cues[i].start)]);
  return gaps;
}

const round3 = (x) => Math.round(x * 1000) / 1000;

// ── Nhận file tải lên theo luồng ─────────────────────────────────────────

const CLIP_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Đọc multipart/form-data từ Request theo luồng: trường chữ vào bộ nhớ (tối đa 128 KB mỗi trường, 1 MB tổng),
 * file ghi thẳng ra đĩa (dir/upload) và dừng ngay khi vượt maxBytes; giọng mẫu (voiceClip, ≤ 2 MB) giữ trong bộ nhớ.
 * Tổng dữ liệu nhận không vượt maxBytes + giọng mẫu + 2 MB phần chữ.
 * @returns {Promise<{fields: Object<string,string>, file: null | {path, name, size, mime}, clip: null | {name, mime, data}}>}
 */
async function readMultipart(req, { dir, maxBytes }) {
  const ct = req.headers.get('content-type') || '';
  const bm = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!/^multipart\/form-data/i.test(ct) || !bm) throw new VideoError('Không đọc được dữ liệu gửi lên.');
  const delim = Buffer.from(`\r\n--${(bm[1] || bm[2]).trim()}`);
  const fields = {};
  let file = null;
  let clip = null;
  let ws = null;
  let part = null; // { name, filename, chunks?, size }
  let state = 'preamble';
  let buf = Buffer.from('\r\n'); // để dòng ranh giới đầu tiên cũng có dạng \r\n--boundary
  let fieldBytes = 0;
  let wsErr = null;

  const writeData = async (data) => {
    if (!data.length || !part) return;
    if (part.clip) { // đoạn ghi âm giọng mẫu (clone giọng VieNeu): nhỏ, giữ trong bộ nhớ
      part.size += data.length;
      if (part.size > CLIP_MAX_BYTES) throw new VideoError('Đoạn ghi âm giọng quá lớn (tối đa 2 MB). Hãy dùng đoạn 3–8 giây.', 413);
      part.chunks.push(data);
      return;
    }
    if (part.filename != null) {
      if (!ws) return; // file thứ hai trở đi: bỏ qua
      if (wsErr) throw wsErr;
      file.size += data.length;
      if (file.size > maxBytes) throw new VideoError(`File quá lớn (tối đa ${Math.round(maxBytes / 1048576)} MB).`, 413);
      if (!ws.write(data)) await once(ws, 'drain');
    } else {
      part.size += data.length;
      fieldBytes += data.length;
      if (part.size > 131072 || fieldBytes > 1048576) throw new VideoError('Dữ liệu gửi lên không hợp lệ.');
      part.chunks.push(data);
    }
  };
  const endPart = async () => {
    if (!part) return;
    if (part.clip) clip = { name: part.filename, mime: part.mime, data: Buffer.concat(part.chunks) };
    else if (part.filename != null) {
      if (ws) {
        if (wsErr) throw wsErr;
        const w = ws;
        ws = null;
        if (!w.closed) { const closed = once(w, 'close'); w.end(); await closed; }
        if (wsErr) throw wsErr;
      }
    } else if (part.name) fields[part.name] = Buffer.concat(part.chunks).toString('utf8');
    part = null;
  };

  const reader = req.body?.getReader();
  const maxTotal = maxBytes + CLIP_MAX_BYTES + 2 * 1048576;
  let total = 0;
  try {
    if (!reader) throw new VideoError('Không đọc được dữ liệu gửi lên.');
    let done = false;
    while (!done) {
      const r = await reader.read();
      if (r.done) done = true;
      else {
        total += r.value.length;
        if (total > maxTotal) throw new VideoError(`File quá lớn (tối đa ${Math.round(maxBytes / 1048576)} MB).`, 413);
        buf = buf.length ? Buffer.concat([buf, r.value]) : Buffer.from(r.value);
      }
      for (;;) {
        if (state === 'preamble' || state === 'body') {
          const i = buf.indexOf(delim);
          if (i < 0) {
            // Giữ lại đuôi có thể là đầu dòng ranh giới.
            const keep = Math.min(buf.length, delim.length - 1);
            if (state === 'body') await writeData(buf.subarray(0, buf.length - keep));
            buf = buf.subarray(buf.length - keep);
            break;
          }
          if (state === 'body') { await writeData(buf.subarray(0, i)); await endPart(); }
          buf = buf.subarray(i + delim.length);
          state = 'after';
        }
        if (state === 'after') {
          if (buf.length < 2) break;
          if (buf[0] === 0x2d && buf[1] === 0x2d) { state = 'end'; break; }
          const nl = buf.indexOf('\r\n');
          if (nl < 0) { if (buf.length > 1024) throw new VideoError('Dữ liệu gửi lên không hợp lệ.'); break; }
          buf = buf.subarray(nl + 2);
          state = 'headers';
        }
        if (state === 'headers') {
          const i = buf.indexOf('\r\n\r\n');
          if (i > 16384 || (i < 0 && buf.length > 16384)) throw new VideoError('Dữ liệu gửi lên không hợp lệ.');
          if (i < 0) break;
          const head = buf.subarray(0, i).toString('utf8');
          buf = buf.subarray(i + 4);
          const disp = head.match(/content-disposition:[^\r\n]*/i)?.[0] || '';
          const name = disp.match(/\bname="([^"]*)"/i)?.[1] || '';
          const fnStar = disp.match(/filename\*=UTF-8''([^;\r\n]+)/i)?.[1];
          let filename = fnStar ? decodeURIComponent(fnStar) : disp.match(/\bfilename="([^"]*)"/i)?.[1];
          const mime = head.match(/content-type:\s*([^\r\n;]+)/i)?.[1]?.trim() || '';
          part = { name, filename: filename ?? null, chunks: [], size: 0 };
          if (filename != null && name === 'file' && !file && filename) {
            filename = path.basename(filename.replace(/\\/g, '/'));
            const p = path.join(dir, 'upload');
            file = { path: p, name: filename, size: 0, mime };
            ws = fs.createWriteStream(p);
            ws.on('error', (e) => { wsErr = e; });
          } else if (filename != null && name === 'voiceClip' && !clip) {
            Object.assign(part, { clip: true, filename: path.basename(String(filename).replace(/\\/g, '/')), mime });
          } else if (filename != null) part.filename = ''; // bỏ qua
          state = 'body';
          continue;
        }
        break;
      }
      if (state === 'end') { await reader.cancel().catch(() => {}); break; }
    }
    if (state !== 'end') throw new VideoError('Tải lên bị gián đoạn. Vui lòng thử lại.');
  } catch (e) {
    // Dừng nhận phần còn lại của request ngay (vượt giới hạn, dữ liệu hỏng).
    if (reader && state !== 'end') reader.cancel().catch(() => {});
    if (ws) {
      const w = ws;
      ws = null;
      // Đợi đóng hẳn file trước khi route xoá thư mục tạm.
      if (!w.closed) { const closed = once(w, 'close').catch(() => {}); w.destroy(); await closed; }
    }
    if (e instanceof UserError) throw e;
    console.warn('[video] nhận file tải lên lỗi:', e?.message);
    throw new VideoError('Tải lên bị gián đoạn. Vui lòng thử lại.');
  }
  return { fields, file: file && file.size > 0 ? file : null, clip: clip && clip.data.length ? clip : null };
}

// ── Tạo job ───────────────────────────────────────────────────────────────

function activeCount(userId) {
  return getDb().prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(userId).n;
}

function tooMany(n) {
  return new VideoError(`Bạn đang có ${n} việc chờ xử lý (tài liệu và video). Đợi bớt rồi gửi thêm (tối đa ${MAX_ACTIVE_JOBS}).`, 429);
}

const fmtCredit = (micro) => (micro / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 4 });

/**
 * Tạo job lồng tiếng video.
 * @param {object} user dòng users
 * @param {{kind:'youtube', url} | {kind:'file', path, name, mime}} input — file đã nằm trong data/tmp (readMultipart)
 * @param {{sourceLang, targetLang, voice, aiVoice, requestId}} opts
 */
/** Kiểm tra rẻ trước khi nhận file tải lên (tránh nhận 500 MB rồi mới báo hết credit). */
function precheckCreate(user, { active = true } = {}) {
  if (user.is_blocked) throw new VideoError('Tài khoản đang bị khoá.', 403);
  if (user.balance_micro <= 0) throw new VideoError('Số dư credit đã hết. Vui lòng nạp thêm.', 402);
  if (!active) return;
  const n0 = activeCount(user.id);
  if (n0 >= MAX_ACTIVE_JOBS) throw tooMany(n0);
}

async function createVideoJob(user, input, opts) {
  precheckCreate(user);
  const o = validateOptions(opts);
  if (o.separate && !separationAvailable()) throw new VideoError('Máy chủ chưa bật tách nhạc nền. Hãy bỏ chọn rồi thử lại.');
  if (o.engine === 'vieneu' && !vieneuAvailable()) throw new VideoError('Máy chủ chưa bật Giọng Việt - VieNeu. Hãy chọn giọng khác rồi thử lại.');
  // Clone giọng: cần đoạn ghi âm và lời xác nhận đây là giọng của chính người dùng.
  let refWav = null;
  const wantClone = o.aiVoice === CLONE && o.engine === 'vieneu';
  if (wantClone) {
    if (!cloneAvailable()) throw new VideoError('Máy chủ chưa bật giọng riêng. Hãy chọn giọng có sẵn.');
    if (!['1', 'true', 'on', true, 1].includes(opts.cloneConsent)) {
      throw new VideoError('Hãy xác nhận đoạn ghi âm là giọng của chính bạn.');
    }
    if (!opts.voiceClip?.data?.length) throw new VideoError('Hãy ghi âm hoặc chọn đoạn giọng mẫu 3–8 giây.');
  }
  const s = videoSettings();
  const prices = currentPrices();

  let src;
  let durationSec;
  let useCaptions = false;
  let ext = '';
  if (input.kind === 'youtube') {
    const { videoId, url } = parseVideoUrl(input.url);
    const info = await probeYouTube(videoId);
    if (info.is_live || info.live_status === 'is_live' || info.live_status === 'is_upcoming') {
      throw new VideoError('Video đang phát trực tiếp hoặc chưa phát. Bạn hãy dùng Dịch Cabin để nghe dịch trực tiếp.');
    }
    durationSec = Number(info.duration) || 0;
    if (!(durationSec > 0)) throw new VideoError('Không biết độ dài video này. Bạn hãy tải file video lên.');
    useCaptions = !!pickCaptionLang(info, o.sourceLang);
    src = { kind: 'youtube', videoId, url, title: String(info.title || '').slice(0, 300) || `YouTube ${videoId}`, hasVideo: 1 };
  } else {
    const base = path.basename(String(input.name || 'video'));
    ext = path.extname(base).toLowerCase().slice(0, 10);
    if (!MEDIA_EXT.includes(ext)) throw new VideoError('Định dạng chưa hỗ trợ. Hãy dùng MP4, MKV, WEBM, MOV, MP3, M4A, WAV, OGG, FLAC.');
    const info = await probeMedia(input.path);
    if (!info || !info.hasAudio) throw new VideoError('File không có tiếng hoặc bị hỏng, không đọc được.');
    durationSec = info.duration;
    if (!(durationSec > 0)) throw new VideoError('Không đọc được độ dài file.');
    const name = base.length > 200 ? base.slice(0, 200 - ext.length) + ext : base;
    src = { kind: 'file', name, mime: String(input.mime || '').slice(0, 100) || null, hasVideo: info.hasVideo ? 1 : 0 };
  }
  if (durationSec > s.maxMinutes * 60) {
    throw new VideoError(`Video dài ${Math.ceil(durationSec / 60)} phút, vượt giới hạn ${s.maxMinutes} phút mỗi lần.`);
  }
  const estimate = estimateVideoMicro({ durationSec, voice: o.engine === 'vieneu' ? 'vieneu' : o.voice, useCaptions, prices });

  let dir = null;
  try {
    // Chuẩn bị giọng mẫu trong try: lỗi ở bất kỳ bước nào sau đó thì finally xoá ngay bản ghi giọng.
    if (wantClone) refWav = await prepareVoiceClip(opts.voiceClip);
    const jobId = tx((d) => {
      const fresh = d.prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(user.id);
      if (!fresh || fresh.is_blocked) throw new VideoError('Tài khoản đang bị khoá.', 403);
      // Báo giá trước: số dư phải đủ cho ước tính cả video (tiền thật trừ theo từng phần khi phần đó xong).
      const held = reservedMicro(d, user.id);
      if (fresh.balance_micro - held < estimate) {
        const holding = held > 0 ? `, trong đó khoảng ${fmtCredit(held)} đang giữ cho việc chờ và đang chạy` : '';
        throw new VideoError(`Cần khoảng ${fmtCredit(estimate)} credit cho video này, số dư còn ${fmtCredit(fresh.balance_micro)}${holding}. Vui lòng nạp thêm${held > 0 ? ' hoặc đợi xong bớt' : ''}.`, 402);
      }
      const { n } = d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(user.id);
      if (n >= MAX_ACTIVE_JOBS) throw tooMany(n);
      const r = d.prepare(
        `INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
           input_price_per_m, output_price_per_m, units_total, estimate_micro, request_id, queued_at)
         VALUES (?, 'video', ?, ?, ?, ?, 'subtitle', 'default', ?, ?, 0, ?, ?, datetime('now'))`
      ).run(user.id, src.kind === 'youtube' ? src.title : src.name, prices.textModel, o.targetLang, o.sourceLang,
        prices.text.in, prices.text.out, estimate, opts.requestId || null);
      const id = Number(r.lastInsertRowid);
      d.prepare(
        `INSERT INTO video_jobs(job_id, source_kind, video_id, url, title, file_mime, has_video, voice, ai_voice,
           duration_sec, part_seconds, used_captions, text_model, prices_json, separate, tts_engine,
           review_readings, lexicon_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, src.kind, src.videoId || null, src.url || null, src.title || src.name, src.mime || null, src.hasVideo,
        o.voice, o.voice === 'ai' ? o.aiVoice : null, durationSec, s.partSeconds, useCaptions ? 1 : 0, prices.textModel,
        JSON.stringify(prices), o.separate ? 1 : 0, o.engine,
        o.reviewReadings ? 1 : 0, o.lexicon.length ? JSON.stringify(o.lexicon) : null);
      dir = jobDir(id);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // rename cùng ổ (data/tmp → data/jobs) tức thì; worker chỉ thấy job khi file đã sẵn sàng.
      if (input.kind === 'file') fs.renameSync(input.path, path.join(dir, 'source' + ext));
      if (refWav) fs.renameSync(refWav, voiceRefPath(id));
      return id;
    });
    return { jobId, estimateMicro: estimate, durationSec };
  } catch (e) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  } finally {
    if (refWav) fs.rmSync(path.dirname(refWav), { recursive: true, force: true });
  }
}

/** Giọng mẫu của job (WAV mono 24 kHz, tối đa 8 giây). Worker xoá khi job kết thúc. */
const voiceRefPath = (jobId) => path.join(jobDir(jobId), 'voice-ref.wav');

/**
 * Đoạn ghi âm giọng mẫu → WAV mono 24 kHz dài 3–8 giây trong thư mục tạm riêng. Trả đường dẫn file.
 * Không lưu bản gốc; nội dung không ghi log.
 */
async function prepareVoiceClip(clip) {
  if (!clip?.data?.length) throw new VideoError('Hãy ghi âm hoặc chọn đoạn giọng mẫu 3–8 giây.');
  const dir = fs.mkdtempSync(path.join(uploadTmpDir(), 'clip-'));
  const raw = path.join(dir, 'raw');
  const out = path.join(dir, 'voice-ref.wav');
  try {
    fs.writeFileSync(raw, clip.data);
    const info = await probeMedia(raw);
    if (!info?.hasAudio) throw new VideoError('Không đọc được đoạn ghi âm giọng. Hãy thử file khác (WAV, MP3, M4A, WEBM).');
    // Chỉ nhận bản ghi âm, không nhận đoạn video (tránh lấy giọng người trong video).
    if (info.hasVideo) throw new VideoError('Giọng mẫu phải là file ghi âm, không phải video.');
    if (info.duration < 3) throw new VideoError('Đoạn ghi âm giọng quá ngắn: cần ít nhất 3 giây nói rõ.');
    await run('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...SAFE_INPUT, '-i', raw, '-t', '8', '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', out], { timeout: 60_000 });
    fs.rmSync(raw, { force: true });
    return out;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (e instanceof UserError) throw e;
    throw new VideoError('Không đọc được đoạn ghi âm giọng. Hãy thử file khác (WAV, MP3, M4A, WEBM).');
  }
}

/** Báo giá: ?url= (đọc thông tin YouTube) hoặc ?durationSec=&voice=. */
async function estimate({ url, durationSec, voice, sourceLang }) {
  const v = VOICES.includes(voice) ? voice : 'none';
  const prices = currentPrices();
  if (url) {
    const { videoId } = parseVideoUrl(url);
    const info = await probeYouTube(videoId);
    const d = Number(info.duration) || 0;
    const hasCaptions = !!pickCaptionLang(info, normalizeSourceLang(sourceLang));
    return {
      durationSec: d, title: info.title || null, hasCaptions,
      isLive: !!(info.is_live || info.live_status === 'is_live'),
      estimateMicro: estimateVideoMicro({ durationSec: d, voice: v, useCaptions: hasCaptions, prices }),
      maxMinutes: videoSettings().maxMinutes,
    };
  }
  const d = Number(durationSec);
  if (!Number.isFinite(d) || d <= 0) throw new VideoError('Thiếu độ dài video.');
  return { durationSec: d, estimateMicro: estimateVideoMicro({ durationSec: d, voice: v, prices }), maxMinutes: videoSettings().maxMinutes };
}

// ── Dữ liệu cho giao diện ─────────────────────────────────────────────────

const STATUS_OUT = { cancelled: 'canceled', out_of_credit: 'failed' };

function partsOf(jobId) {
  return getDb().prepare('SELECT * FROM video_parts WHERE job_id = ? ORDER BY n').all(jobId);
}

/** File của phần n. kind: 'audio' (đã trộn), 'video' (mp4 đã ghép), 'voice' (chỉ giọng lồng tiếng), 'bg' (nhạc nền/tiếng gốc). */
const PART_KINDS = ['audio', 'video', 'voice', 'bg'];
function partPath(jobId, n, kind) {
  const name = kind === 'video' ? `p${n}.mp4` : kind === 'voice' || kind === 'bg' ? `p${n}.${kind}.m4a` : `p${n}.m4a`;
  return path.join(jobDir(jobId), 'parts', name);
}

// Phần đang chạy đã làm được bao nhiêu (ước lượng theo bước; đọc giọng tính theo số câu đã đọc).
const STAGE_AT = { fetch: 0.02, separate: 0.08, transcribe: 0.2, translate: 0.35, review: 0.42, voice: 0.45, mux: 0.9 };
function partFraction(p, voice) {
  const at = STAGE_AT[p.stage] ?? 0.05;
  if (p.stage === 'voice' && p.stage_total > 0) return at + 0.43 * Math.min(1, (p.stage_done || 0) / p.stage_total);
  // Không đọc giọng: dịch xong là gần hết việc.
  if (voice !== 'ai' && p.stage === 'translate') return 0.7;
  return at;
}

function jobSummary(row, parts) {
  const active = row.status === 'queued' || row.status === 'running';
  // Phát được tới hết dãy phần liên tục đã xong; job đã kết thúc thì cả video (phần lỗi không có phụ đề).
  let readyUntil = 0;
  for (const p of parts) { if (p.status !== 'done') break; readyUntil = p.end_sec; }
  if (!active && row.status === 'done') readyUntil = row.duration_sec;
  const doneParts = parts.filter(p => p.status === 'done').length;
  let progress = row.progress;
  const runningPart = parts.find(p => p.status === 'running');
  if (parts.length) {
    const running = parts.filter(p => p.status === 'running').reduce((a, p) => a + partFraction(p, row.voice), 0);
    progress = Math.min(1, (doneParts + parts.filter(p => p.status === 'failed').length + running) / parts.length);
  }
  if (row.status === 'done') progress = 1;
  const stage = row.status === 'done' ? 'done' : (runningPart?.stage || row.stage);
  // Tiến độ trong bước đang chạy (đọc giọng: câu đã đọc / tổng số câu của phần).
  const stageProgress = runningPart?.stage_total > 0 ? { done: runningPart.stage_done || 0, total: runningPart.stage_total } : null;
  // Đang chờ người dùng duyệt cách đọc (VieNeu): gửi danh sách gợi ý để trang video hiện bảng sửa.
  let review = null;
  const rp = parts.find(p => p.status === 'running' && p.stage === 'review' && !p.readings_ok && p.readings_json);
  if (rp) {
    try { review = { part: rp.n, readings: JSON.parse(rp.readings_json), until: rp.review_until }; } catch { /* bỏ qua */ }
  }
  return {
    id: row.id,
    status: STATUS_OUT[row.status] || row.status,
    stage,
    stage_progress: stageProgress,
    review,
    review_readings: !!row.review_readings,
    progress: Math.round(progress * 1000) / 1000,
    source: row.source_kind === 'youtube'
      ? { kind: 'youtube', videoId: row.video_id, url: row.url, title: row.title }
      : { kind: 'file', name: row.file_name, mime: row.file_mime, hasVideo: !!row.has_video },
    duration_sec: row.duration_sec,
    source_lang: row.source_lang,
    target_lang: row.target_lang,
    voice: row.voice,
    ai_voice: row.ai_voice,
    separate: !!row.separate,
    tts_engine: row.tts_engine || null,
    used_captions: !!row.used_captions,
    cost_micro: row.cost_micro,
    estimate_micro: row.estimate_micro,
    error: row.error || row.warning || null,
    created_at: row.created_at,
    finished_at: row.finished_at,
    purged: !!row.content_purged_at,
    part_seconds: row.part_seconds,
    parts: parts.map(p => ({ n: p.n, start: p.start_sec, end: p.end_sec, status: p.status,
      audio: !!p.has_audio && !p.acked_at, video: !!p.has_video && !p.acked_at,
      voice: !!p.has_stems && !p.acked_at, bg: !!p.has_stems && !p.acked_at, acked: !!p.acked_at })),
    parts_done: doneParts,
    ready_until: readyUntil,
    // Không giữ file trọn bộ trên máy chủ (bộ nhớ máy chủ có hạn): trình duyệt lưu và tải từng phần.
    files: { audio: false, video: false },
  };
}

const VIEW_SQL = `SELECT j.*, v.source_kind, v.video_id, v.url, v.title, v.file_mime, v.has_video, v.voice, v.ai_voice,
  v.duration_sec, v.part_seconds, v.stage, v.progress, v.used_captions, v.warning, v.text_model, v.prices_json, v.separate, v.tts_engine,
  v.review_readings
  FROM jobs j JOIN video_jobs v ON v.job_id = j.id`;

function getVideoJob(jobId) {
  return getDb().prepare(`${VIEW_SQL} WHERE j.id = ?`).get(jobId);
}

/** Job video của user (admin xem được mọi job) hoặc null. */
function getVideoJobForUser(jobId, userId, isAdmin = false) {
  const j = Number.isSafeInteger(jobId) ? getVideoJob(jobId) : null;
  if (!j || (j.user_id !== userId && !isAdmin)) return null;
  return j;
}

/** { job, cues? } cho GET /api/video/:id. cues: các phần đã xong (chưa ack) có n ≥ fromPart. */
function jobView(row, { fromPart = 0 } = {}) {
  const parts = partsOf(row.id);
  const job = jobSummary(row, parts);
  const cues = [];
  for (const p of parts) {
    if (p.n < fromPart || p.status !== 'done' || !p.cues_json) continue;
    try { for (const c of JSON.parse(p.cues_json)) cues.push(c); } catch { /* bỏ qua phần hỏng */ }
  }
  return cues.length || job.status === 'done' ? { job, cues } : { job };
}

function listVideos(userId, { size, offset }) {
  const d = getDb();
  const rows = d.prepare(`${VIEW_SQL} WHERE j.user_id = ? AND j.kind = 'video' AND j.hidden_at IS NULL ORDER BY j.id DESC LIMIT ? OFFSET ?`)
    .all(userId, size, offset);
  const { total } = d.prepare("SELECT COUNT(*) AS total FROM jobs WHERE user_id = ? AND kind = 'video' AND hidden_at IS NULL").get(userId);
  const active = !!d.prepare("SELECT 1 FROM jobs WHERE user_id = ? AND kind = 'video' AND status IN ('queued', 'running') LIMIT 1").get(userId);
  return { jobs: rows.map(r => jobSummary(r, partsOf(r.id))), total, active };
}

// ── Ack, xoá ──────────────────────────────────────────────────────────────

/** Trình duyệt đã lưu phần n: xoá ngay phụ đề và file của phần đó. Hết phần cần giữ thì xoá cả job. */
function ackPart(jobId, n) {
  const changed = tx((d) => {
    const r = d.prepare(
      `UPDATE video_parts SET cues_json = NULL, readings_json = NULL, has_audio = 0, has_video = 0, has_stems = 0, acked_at = datetime('now')
       WHERE job_id = ? AND n = ? AND status = 'done' AND acked_at IS NULL`
    ).run(jobId, n);
    return Number(r.changes) === 1;
  });
  if (changed) for (const k of PART_KINDS) fs.rmSync(partPath(jobId, n, k), { force: true });
  maybePurgeAll(jobId);
  return changed;
}

/** Người dùng duyệt xong cách đọc của phần n (chỉ khi phần đó đang chờ duyệt). */
function submitReadings(jobId, n, list) {
  const readings = cleanReadings(list, 300);
  const r = getDb().prepare(
    `UPDATE video_parts SET readings_json = ?, readings_ok = 1
     WHERE job_id = ? AND n = ? AND status = 'running' AND stage = 'review' AND (readings_ok IS NULL OR readings_ok = 0)
       AND review_until > ?`
  ).run(JSON.stringify(readings), jobId, n, Date.now());
  return Number(r.changes) === 1;
}

/** Ack không kèm phần: job đã kết thúc thì xoá hết (purgeJob); đang chạy thì xoá các phần đã xong. */
function ackAll(jobId) {
  const { purgeJob } = require('./retention');
  if (purgeJob(jobId)) return true;
  for (const p of partsOf(jobId)) if (p.status === 'done' && !p.acked_at) ackPart(jobId, p.n);
  return false;
}

function maybePurgeAll(jobId) {
  const j = getDb().prepare('SELECT status, content_purged_at FROM jobs WHERE id = ?').get(jobId);
  if (!j || j.content_purged_at || j.status === 'queued' || j.status === 'running') return;
  const left = getDb().prepare("SELECT 1 FROM video_parts WHERE job_id = ? AND status = 'done' AND acked_at IS NULL LIMIT 1").get(jobId);
  if (!left) require('./retention').purgeJob(jobId);
}

// ── Trả file có Range ───────────────────────────────────────

/** Trả file (có Range để tua). Mở file một lần rồi stream từ chính handle đó. */
async function fileResponse(req, file, { type, downloadName = null }) {
  let fh;
  try { fh = await fs.promises.open(file, 'r'); } catch (e) {
    if (e.code === 'ENOENT') return Response.json({ error: 'File chưa sẵn sàng hoặc đã được xoá khỏi máy chủ.' }, { status: 404 });
    throw e;
  }
  let size;
  try { size = (await fh.stat()).size; } catch (e) { await fh.close().catch(() => {}); throw e; }
  const headers = {
    'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
  };
  if (downloadName) {
    const { contentDisposition } = require('./filename');
    headers['Content-Disposition'] = contentDisposition(downloadName, `long-tieng${path.extname(file)}`);
  }
  const range = req.headers.get('range');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    const m = range.match(/^bytes=(\d*)-(\d*)$/i);
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
      else { start = Math.max(0, size - Number(m[2])); }
      if (start > end || start >= size) {
        await fh.close().catch(() => {});
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' } });
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
  }
  headers['Content-Length'] = String(size === 0 ? 0 : end - start + 1);
  if (size === 0) { await fh.close().catch(() => {}); return new Response(null, { status, headers }); }
  return new Response(Readable.toWeb(fh.createReadStream({ start, end })), { status, headers });
}

/** GET audio/media: ?part=n → file của phần n. Máy chủ không giữ file trọn bộ. */
async function mediaResponse(req, row, kind) {
  if (row.voice !== 'ai') return Response.json({ error: 'Chỉ có file khi chọn giọng AI.' }, { status: 404 });
  if (row.content_purged_at) return Response.json({ error: 'Máy chủ không còn giữ file này. File chỉ lưu trên trình duyệt đã tải về.' }, { status: 410 });
  const sp = new URL(req.url).searchParams;
  const type = kind === 'video' ? 'video/mp4' : 'audio/mp4';
  const dl = sp.get('download') === '1'
    ? require('./filename').downloadName(row.file_name, row.target_lang, kind === 'video' ? 'mp4' : 'm4a') : null;
  if (sp.has('part')) {
    const n = /^\d{1,6}$/.test(sp.get('part') || '') ? Number(sp.get('part')) : -1;
    if (n < 0) return Response.json({ error: 'Phần không hợp lệ.' }, { status: 400 });
    return fileResponse(req, partPath(row.id, n, kind), { type, downloadName: dl });
  }
  return Response.json({ error: 'Máy chủ không giữ file trọn bộ. Hãy tải từng phần đã lưu trên trình duyệt.' }, { status: 404 });
}

// ── Xuất Word từ cues gửi lên (không lưu) ─────────────────────────────────

function clock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2, '0')).join(':');
}

/** cues [{start,end,text,translated}] → Buffer .docx. mode: 'translated' | 'source' | 'bilingual'. */
async function exportDocx({ cues, mode = 'bilingual', title = '' }) {
  if (!Array.isArray(cues) || !cues.length) throw new VideoError('Không có phụ đề để xuất.');
  if (cues.length > 20_000) throw new VideoError('Quá nhiều câu phụ đề.');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = require('docx');
  const m = ['translated', 'source', 'bilingual'].includes(mode) ? mode : 'bilingual';
  const clean = (t) => String(t ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').slice(0, 2000);
  const children = [];
  const t = clean(title).slice(0, 300);
  if (t) children.push(new Paragraph({ text: t, heading: HeadingLevel.HEADING_1 }));
  for (const c of cues) {
    if (!c || typeof c !== 'object') continue;
    const runs = [new TextRun({ text: `[${clock(c.start)} → ${clock(c.end)}] `, bold: true, color: '666666' })];
    const src = clean(c.text);
    const tr = clean(c.translated);
    if (m === 'source') runs.push(new TextRun(src));
    else if (m === 'translated') runs.push(new TextRun(tr || src));
    else {
      runs.push(new TextRun(src));
      if (tr) runs.push(new TextRun({ text: tr, break: 1, italics: true }));
    }
    children.push(new Paragraph({ children: runs, spacing: { after: 120 } }));
  }
  const doc = new Document({
    styles: { default: { document: { run: { font: 'Times New Roman', size: 24 } } } },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

/** Thư mục tạm nhận file tải lên (data/tmp, retention.cleanupTmp dọn bản sót). */
function uploadTmpDir() {
  const root = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'video-'));
}

module.exports = {
  SAFE_INPUT,
  VideoError, LANG_CODES, VOICES,
  demucsBin, separationAvailable, vieneuUrl, vieneuAvailable, cloneAvailable, voiceRefPath, CLONE, VIENEU_VOICES,
  parseVideoUrl, ytdlpBin, ytdlpExtra, run, youtubeError, probeYouTube, pickCaptionLang, probeMedia,
  videoSettings, currentPrices, usageCost, estimateVideoMicro, normalizeSourceLang, validateOptions,
  buildCues, cuesFromSegments, parseJson3, parseVtt, planParts, cueGaps,
  readMultipart, precheckCreate, createVideoJob, estimate, getVideoJob, getVideoJobForUser, jobView, listVideos, partsOf,
  cleanReadings, readingKey, parseLexicon, LEXICON_MAX, submitReadings,
  ackPart, ackAll, fileResponse, mediaResponse, exportDocx, uploadTmpDir, partPath, maybePurgeAll,
};

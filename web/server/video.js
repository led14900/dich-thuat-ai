/**
 * video.js — Thuyết minh video (docs/video/THIET-KE.md), phần dùng chung cho route web và worker.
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
const { getModel, costMicro } = require('./billing');
const { LANGUAGES, UserError, MAX_ACTIVE_JOBS } = require('./ingest');

const LANG_SET = new Set(LANGUAGES.map(l => l[0]));
// Tên ngôn ngữ (dùng chung danh sách với tài liệu) ⇄ mã ISO cho API chép lời và phụ đề YouTube.
const LANG_CODES = {
  Vietnamese: 'vi', English: 'en', 'Chinese (Simplified)': 'zh', 'Chinese (Traditional)': 'zh-Hant', Japanese: 'ja',
  Korean: 'ko', French: 'fr', German: 'de', Spanish: 'es', Russian: 'ru', Thai: 'th', Indonesian: 'id', Lao: 'lo',
  Khmer: 'km', Portuguese: 'pt', Italian: 'it', Arabic: 'ar', Hindi: 'hi',
};
const CODE_NAMES = Object.fromEntries(Object.entries(LANG_CODES).map(([n, c]) => [c.toLowerCase(), n]));

const VOICES = ['none', 'browser', 'ai'];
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

function run(bin, args, { timeout = 60_000, signal, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, signal, maxBuffer, encoding: 'utf8' }, (err, stdout, stderr) => {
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
  const m = String(err?.stderr || err?.message || '');
  console.warn('[video] yt-dlp lỗi:', m.slice(-500));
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

/** ffprobe: độ dài (giây), có hình / có tiếng không. File hỏng hoặc không phải media thì null. */
async function probeMedia(file, { signal } = {}) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type',
      '-of', 'json', file], { timeout: 60_000, signal });
    const j = JSON.parse(stdout);
    const types = (j.streams || []).map(s => s.codec_type);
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
  const n = Number(getSetting(key));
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

/** Giá chốt vào job lúc tạo (USD / 1M token), như job tài liệu: admin đổi giá giữa chừng không ảnh hưởng job đang chạy. */
function currentPrices() {
  const s = videoSettings();
  const m = getModel(s.textModel);
  if (!m || !(m.input_price_per_m > 0) || !(m.output_price_per_m > 0)) {
    console.error(`[video] model dịch ${s.textModel} chưa có trong bảng models hoặc chưa có giá`);
    throw new VideoError('Tính năng thuyết minh video đang tạm dừng. Vui lòng thử lại sau.', 503);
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
const EST = { transcribeOut: 4, textIn: 12, textOut: 6, ttsIn: 6, speechRatio: 0.85 };

function estimateVideoMicro({ durationSec, voice, useCaptions = false, prices = currentPrices() }) {
  const d = Math.max(1, Number(durationSec) || 0);
  const aps = prices.audioTokensPerSec;
  return usageCost({
    transcribeIn: useCaptions ? 0 : Math.ceil(d * aps),
    transcribeOut: useCaptions ? 0 : Math.ceil(d * EST.transcribeOut),
    textIn: Math.ceil(d * EST.textIn),
    textOut: Math.ceil(d * EST.textOut),
    ttsIn: voice === 'ai' ? Math.ceil(d * EST.ttsIn) : 0,
    ttsOut: voice === 'ai' ? Math.ceil(d * EST.speechRatio * aps) : 0,
  }, prices);
}

// ── Ngôn ngữ, tuỳ chọn ────────────────────────────────────────────────────

/** 'auto' | mã ('en', 'zh-Hant') | tên trong LANGUAGES → 'auto' hoặc mã. */
function normalizeSourceLang(v) {
  const s = String(v || 'auto').trim();
  if (!s || s.toLowerCase() === 'auto') return 'auto';
  if (LANG_CODES[s]) return LANG_CODES[s];
  const name = CODE_NAMES[s.toLowerCase()] || CODE_NAMES[s.toLowerCase().split('-')[0]];
  if (name) return LANG_CODES[name];
  throw new VideoError('Ngôn ngữ nguồn không hợp lệ.');
}

function validateOptions(o) {
  const sourceLang = normalizeSourceLang(o.sourceLang);
  const targetLang = String(o.targetLang || 'Vietnamese');
  if (!LANG_SET.has(targetLang)) throw new VideoError('Ngôn ngữ đích không hợp lệ.');
  if (sourceLang !== 'auto' && LANG_CODES[targetLang] === sourceLang) {
    throw new VideoError('Ngôn ngữ nguồn và ngôn ngữ đích giống nhau. Hãy chọn ngôn ngữ đích khác.');
  }
  const voice = String(o.voice || 'none');
  if (!VOICES.includes(voice)) throw new VideoError('Kiểu giọng thuyết minh không hợp lệ.');
  const aiVoice = /^[A-Za-z][A-Za-z-]{1,30}$/.test(String(o.aiVoice || '')) ? String(o.aiVoice) : 'Kore';
  return { sourceLang, targetLang, voice, aiVoice };
}

// ── Cắt câu phụ đề ────────────────────────────────────────────────────────

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u0e00-\u0e7f\u0e80-\u0eff\u1780-\u17ff]/;
const SENT_END = /[.!?。！？…]["'”’)\]]*$/;
const CUE = { maxChars: 84, maxSec: 7, pauseSec: 0.8, commaChars: 50 };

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
 * Câu phụ đề từ mốc thời gian từng từ (giây). Cắt khi: hết câu; nghỉ > 0,8 giây; dài quá 84 ký tự (2 dòng × 42)
 * hoặc quá 7 giây; dài hơn 50 ký tự mà gặp dấu phẩy.
 * @returns {{start:number, end:number, text:string}[]}
 */
function buildCues(words, opts = {}) {
  const o = { ...CUE, ...opts };
  const out = [];
  let cur = null;
  const push = () => { if (cur && cur.text.trim()) out.push({ start: cur.start, end: cur.end, text: cur.text.trim() }); cur = null; };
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
    if (SENT_END.test(cur.text) || (cur.text.length >= o.commaChars && /[,，、;；]$/.test(cur.text))) push();
  }
  push();
  return out;
}

/** Không có mốc từng từ: cắt segment thành câu, chia thời gian theo số ký tự. */
function cuesFromSegments(segments, opts = {}) {
  const o = { ...CUE, ...opts };
  const out = [];
  for (const s of segments || []) {
    const text = String(s?.text || '').replace(/\s+/g, ' ').trim();
    const start = Number(s?.start);
    const end = Number(s?.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    // Cắt sau dấu câu, rồi gộp lại cho tới giới hạn ký tự.
    const pieces = text.match(/[^.!?。！？…]+[.!?。！？…]*["'”’)]*\s*/g) || [text];
    const chunks = [];
    for (const p of pieces.map(x => x.trim()).filter(Boolean)) {
      if (chunks.length && (chunks.at(-1) + ' ' + p).length <= o.maxChars && !SENT_END.test(chunks.at(-1))) chunks[chunks.length - 1] += ' ' + p;
      else if (p.length > o.maxChars) {
        let rest = p;
        while (rest.length > o.maxChars) {
          let cut = rest.lastIndexOf(' ', o.maxChars);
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
  for (const ev of j.events || []) {
    if (!Array.isArray(ev.segs)) continue;
    const t = ev.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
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
  for (const block of String(text).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(b);
    const t = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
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

/**
 * Đọc multipart/form-data từ Request theo luồng: trường chữ vào bộ nhớ (tối đa 64 KB mỗi trường),
 * file ghi thẳng ra đĩa (dir/upload) và dừng ngay khi vượt maxBytes.
 * @returns {Promise<{fields: Object<string,string>, file: null | {path, name, size, mime}}>}
 */
async function readMultipart(req, { dir, maxBytes }) {
  const ct = req.headers.get('content-type') || '';
  const bm = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!/^multipart\/form-data/i.test(ct) || !bm) throw new VideoError('Không đọc được dữ liệu gửi lên.');
  const delim = Buffer.from(`\r\n--${(bm[1] || bm[2]).trim()}`);
  const fields = {};
  let file = null;
  let ws = null;
  let part = null; // { name, filename, chunks?, size }
  let state = 'preamble';
  let buf = Buffer.from('\r\n'); // để dòng ranh giới đầu tiên cũng có dạng \r\n--boundary
  let fieldBytes = 0;
  let wsErr = null;

  const writeData = async (data) => {
    if (!data.length || !part) return;
    if (part.filename != null) {
      if (!ws) return; // file thứ hai trở đi: bỏ qua
      if (wsErr) throw wsErr;
      file.size += data.length;
      if (file.size > maxBytes) throw new VideoError(`File quá lớn (tối đa ${Math.round(maxBytes / 1048576)} MB).`, 413);
      if (!ws.write(data)) await once(ws, 'drain');
    } else {
      part.size += data.length;
      fieldBytes += data.length;
      if (part.size > 65536 || fieldBytes > 1048576) throw new VideoError('Dữ liệu gửi lên không hợp lệ.');
      part.chunks.push(data);
    }
  };
  const endPart = async () => {
    if (!part) return;
    if (part.filename != null) {
      if (ws) { ws.end(); await once(ws, 'close'); ws = null; }
    } else if (part.name) fields[part.name] = Buffer.concat(part.chunks).toString('utf8');
    part = null;
  };

  try {
    const reader = req.body?.getReader();
    if (!reader) throw new VideoError('Không đọc được dữ liệu gửi lên.');
    let done = false;
    while (!done) {
      const r = await reader.read();
      if (r.done) done = true;
      else buf = buf.length ? Buffer.concat([buf, Buffer.from(r.value)]) : Buffer.from(r.value);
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
          if (nl < 0) break;
          buf = buf.subarray(nl + 2);
          state = 'headers';
        }
        if (state === 'headers') {
          const i = buf.indexOf('\r\n\r\n');
          if (i < 0) { if (buf.length > 16384) throw new VideoError('Dữ liệu gửi lên không hợp lệ.'); break; }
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
  return { fields, file: file && file.size > 0 ? file : null };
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
 * Tạo job thuyết minh video.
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
  const estimate = estimateVideoMicro({ durationSec, voice: o.voice, useCaptions, prices });

  let dir = null;
  try {
    const jobId = tx((d) => {
      const fresh = d.prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(user.id);
      if (!fresh || fresh.is_blocked) throw new VideoError('Tài khoản đang bị khoá.', 403);
      // Báo giá trước: số dư phải đủ cho ước tính cả video (tiền thật trừ theo từng phần khi phần đó xong).
      if (fresh.balance_micro < estimate) {
        throw new VideoError(`Cần khoảng ${fmtCredit(estimate)} credit cho video này, số dư còn ${fmtCredit(fresh.balance_micro)}. Vui lòng nạp thêm.`, 402);
      }
      const { n } = d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(user.id);
      if (n >= MAX_ACTIVE_JOBS) throw tooMany(n);
      const r = d.prepare(
        `INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
           input_price_per_m, output_price_per_m, units_total, estimate_micro, request_id)
         VALUES (?, 'video', ?, ?, ?, ?, 'subtitle', 'default', ?, ?, 0, ?, ?)`
      ).run(user.id, src.kind === 'youtube' ? src.title : src.name, prices.textModel, o.targetLang, o.sourceLang,
        prices.text.in, prices.text.out, estimate, opts.requestId || null);
      const id = Number(r.lastInsertRowid);
      d.prepare(
        `INSERT INTO video_jobs(job_id, source_kind, video_id, url, title, file_mime, has_video, voice, ai_voice,
           duration_sec, part_seconds, used_captions, text_model, prices_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, src.kind, src.videoId || null, src.url || null, src.title || src.name, src.mime || null, src.hasVideo,
        o.voice, o.voice === 'ai' ? o.aiVoice : null, durationSec, s.partSeconds, useCaptions ? 1 : 0, prices.textModel,
        JSON.stringify(prices));
      dir = jobDir(id);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // rename cùng ổ (data/tmp → data/jobs) tức thì; worker chỉ thấy job khi file đã sẵn sàng.
      if (input.kind === 'file') fs.renameSync(input.path, path.join(dir, 'source' + ext));
      return id;
    });
    return { jobId, estimateMicro: estimate, durationSec };
  } catch (e) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    throw e;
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

function fullPath(jobId, kind) {
  return path.join(jobDir(jobId), kind === 'video' ? 'full.mp4' : 'full.m4a');
}
function partPath(jobId, n, kind) {
  return path.join(jobDir(jobId), 'parts', `p${n}.${kind === 'video' ? 'mp4' : 'm4a'}`);
}

function jobSummary(row, parts) {
  const active = row.status === 'queued' || row.status === 'running';
  const allDone = parts.length > 0 && parts.every(p => p.status === 'done');
  // Phát được tới hết dãy phần liên tục đã xong; job đã kết thúc thì cả video (phần lỗi không có phụ đề).
  let readyUntil = 0;
  for (const p of parts) { if (p.status !== 'done') break; readyUntil = p.end_sec; }
  if (!active && row.status === 'done') readyUntil = row.duration_sec;
  const canFull = (kind) => row.voice === 'ai' && !row.content_purged_at && (
    fs.existsSync(fullPath(row.id, kind))
    || (allDone && parts.every(p => (kind === 'video' ? p.has_video : p.has_audio))));
  const doneParts = parts.filter(p => p.status === 'done').length;
  let progress = row.progress;
  if (parts.length) {
    const running = parts.filter(p => p.status === 'running').length;
    progress = Math.min(1, (doneParts + parts.filter(p => p.status === 'failed').length + running * 0.4) / parts.length);
  }
  if (row.status === 'done') progress = 1;
  const stage = row.status === 'done' ? 'done' : (parts.find(p => p.status === 'running')?.stage || row.stage);
  return {
    id: row.id,
    status: STATUS_OUT[row.status] || row.status,
    stage,
    progress: Math.round(progress * 1000) / 1000,
    source: row.source_kind === 'youtube'
      ? { kind: 'youtube', videoId: row.video_id, url: row.url, title: row.title }
      : { kind: 'file', name: row.file_name, mime: row.file_mime, hasVideo: !!row.has_video },
    duration_sec: row.duration_sec,
    source_lang: row.source_lang,
    target_lang: row.target_lang,
    voice: row.voice,
    ai_voice: row.ai_voice,
    used_captions: !!row.used_captions,
    cost_micro: row.cost_micro,
    estimate_micro: row.estimate_micro,
    error: row.error || row.warning || null,
    created_at: row.created_at,
    finished_at: row.finished_at,
    purged: !!row.content_purged_at,
    part_seconds: row.part_seconds,
    parts: parts.map(p => ({ n: p.n, start: p.start_sec, end: p.end_sec, status: p.status,
      audio: !!p.has_audio && !p.acked_at, video: !!p.has_video && !p.acked_at, acked: !!p.acked_at })),
    parts_done: doneParts,
    ready_until: readyUntil,
    files: { audio: canFull('audio'), video: canFull('video') },
  };
}

const VIEW_SQL = `SELECT j.*, v.source_kind, v.video_id, v.url, v.title, v.file_mime, v.has_video, v.voice, v.ai_voice,
  v.duration_sec, v.part_seconds, v.stage, v.progress, v.used_captions, v.warning, v.text_model, v.prices_json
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

/** Trình duyệt đã lưu phần n: xoá phụ đề của phần đó. File phần xoá ngay nếu không còn cần để nối file trọn bộ. */
function ackPart(jobId, n) {
  const changed = tx((d) => {
    const r = d.prepare(
      `UPDATE video_parts SET cues_json = NULL, acked_at = datetime('now')
       WHERE job_id = ? AND n = ? AND status = 'done' AND acked_at IS NULL`
    ).run(jobId, n);
    return Number(r.changes) === 1;
  });
  dropAckedFiles(jobId);
  maybePurgeAll(jobId);
  return changed;
}

/**
 * Xoá file của các phần đã ack, trừ khi còn cần để nối file trọn bộ
 * (giọng AI, job chưa xong hoặc đã xong đủ phần mà chưa nối xong).
 */
function dropAckedFiles(jobId) {
  const j = getDb().prepare('SELECT j.status, v.voice FROM jobs j JOIN video_jobs v ON v.job_id = j.id WHERE j.id = ?').get(jobId);
  if (!j) return;
  const parts = partsOf(jobId);
  if (j.voice === 'ai' && (j.status === 'queued' || j.status === 'running' || fullPending(jobId, j, parts))) return;
  for (const p of parts) {
    if (!p.acked_at || !(p.has_audio || p.has_video)) continue;
    for (const k of ['audio', 'video']) fs.rmSync(partPath(jobId, p.n, k), { force: true });
    getDb().prepare('UPDATE video_parts SET has_audio = 0, has_video = 0 WHERE job_id = ? AND n = ?').run(jobId, p.n);
  }
}

/** Giọng AI, job xong đủ phần, file phần còn đủ mà file trọn bộ chưa nối xong: phải giữ file phần và job. */
function fullPending(jobId, j, parts = partsOf(jobId)) {
  if (j.voice !== 'ai' || j.status !== 'done') return false;
  if (!parts.length || parts.some(p => p.status !== 'done')) return false;
  return ['audio', 'video'].some(kind => parts.every(p => (kind === 'video' ? p.has_video : p.has_audio))
    && !fs.existsSync(fullPath(jobId, kind)));
}

/** Worker gọi khi job kết thúc: nối file trọn bộ ngay (nếu đủ phần) rồi dọn file phần đã ack. */
async function finalizeFiles(jobId) {
  const row = getDb().prepare("SELECT j.id, j.status, v.voice FROM jobs j JOIN video_jobs v ON v.job_id = j.id WHERE j.id = ?").get(jobId);
  if (!row) return;
  if (row.voice === 'ai' && row.status === 'done') {
    for (const kind of ['audio', 'video']) await ensureFull(row, kind);
  }
  dropAckedFiles(jobId);
  maybePurgeAll(jobId);
}

/** Ack không kèm phần: job đã kết thúc thì xoá hết (purgeJob); đang chạy thì xoá các phần đã xong. */
function ackAll(jobId) {
  const { purgeJob } = require('./retention');
  if (purgeJob(jobId)) return true;
  for (const p of partsOf(jobId)) if (p.status === 'done' && !p.acked_at) ackPart(jobId, p.n);
  return false;
}

function maybePurgeAll(jobId) {
  const j = getDb().prepare('SELECT j.status, j.content_purged_at, v.voice FROM jobs j JOIN video_jobs v ON v.job_id = j.id WHERE j.id = ?').get(jobId);
  if (!j || j.content_purged_at || j.status === 'queued' || j.status === 'running') return;
  // Worker đang nối file trọn bộ (khách ack phần cuối ngay sau khi job xong): chưa được xoá.
  if (fullPending(jobId, j)) return;
  const left = getDb().prepare("SELECT 1 FROM video_parts WHERE job_id = ? AND status = 'done' AND acked_at IS NULL LIMIT 1").get(jobId);
  // Còn file trọn bộ chưa tải thì vẫn giữ tới hạn result_ttl_hours.
  if (!left && !fs.existsSync(fullPath(jobId, 'audio')) && !fs.existsSync(fullPath(jobId, 'video'))) {
    require('./retention').purgeJob(jobId);
  }
}

// ── File trọn bộ, trả file có Range ───────────────────────────────────────

const building = new Map();
/** Nối các file phần thành file trọn bộ (ffmpeg concat, không mã hoá lại). null nếu chưa đủ phần. */
async function ensureFull(row, kind) {
  const out = fullPath(row.id, kind);
  if (fs.existsSync(out)) return out;
  const parts = partsOf(row.id);
  if (!parts.length || parts.some(p => p.status !== 'done' || !(kind === 'video' ? p.has_video : p.has_audio))) return null;
  const key = `${row.id}:${kind}`;
  if (!building.has(key)) {
    building.set(key, (async () => {
      // Web và worker là hai tiến trình: tên file tạm theo pid để không ghi đè nhau.
      const list = `${out}.${process.pid}.txt`;
      fs.writeFileSync(list, parts.map(p => `file '${partPath(row.id, p.n, kind).replace(/'/g, "'\\''")}'`).join('\n'));
      const tmp = `${out}.${process.pid}.tmp${path.extname(out)}`;
      try {
        await run('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy',
          '-movflags', '+faststart', tmp], { timeout: 30 * 60_000 });
        fs.renameSync(tmp, out);
      } finally {
        fs.rmSync(list, { force: true });
        fs.rmSync(tmp, { force: true });
      }
      return out;
    })().finally(() => building.delete(key)));
  }
  return building.get(key);
}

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
    headers['Content-Disposition'] = contentDisposition(downloadName, `thuyet-minh${path.extname(file)}`);
  }
  const range = req.headers.get('range');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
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

/** GET audio/media: ?part=n → file phần; không có part → file trọn bộ (nối khi mọi phần xong). */
async function mediaResponse(req, row, kind) {
  if (row.voice !== 'ai') return Response.json({ error: 'Chỉ có file khi chọn giọng AI.' }, { status: 404 });
  if (row.content_purged_at) return Response.json({ error: 'Máy chủ không còn giữ file này. File chỉ lưu trên trình duyệt đã tải về.' }, { status: 410 });
  const sp = new URL(req.url).searchParams;
  const type = kind === 'video' ? 'video/mp4' : 'audio/mp4';
  const dl = sp.get('download') === '1'
    ? require('./filename').downloadName(row.file_name, row.target_lang, kind === 'video' ? 'mp4' : 'm4a') : null;
  if (sp.has('part')) {
    const n = Number(sp.get('part'));
    if (!Number.isSafeInteger(n) || n < 0) return Response.json({ error: 'Phần không hợp lệ.' }, { status: 400 });
    return fileResponse(req, partPath(row.id, n, kind), { type, downloadName: dl });
  }
  let file;
  try { file = await ensureFull(row, kind); } catch (e) {
    console.error(`[video] job #${row.id} không nối được file trọn bộ:`, e.message);
    return Response.json({ error: 'Chưa dựng được file trọn bộ. Vui lòng thử lại.' }, { status: 500 });
  }
  if (!file) return Response.json({ error: 'Chưa xử lý xong mọi phần, hoặc một số phần đã được xoá khỏi máy chủ.' }, { status: 409 });
  return fileResponse(req, file, { type, downloadName: dl });
}

// ── Xuất Word từ cues gửi lên (không lưu) ─────────────────────────────────

function clock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2, '0')).join(':');
}

/** cues [{start,end,text,translated}] → Buffer .docx. mode: 'translated' | 'source' | 'bilingual'. */
async function exportDocx({ cues, mode = 'bilingual', title = '' }) {
  if (!Array.isArray(cues) || !cues.length) throw new VideoError('Không có phụ đề để xuất.');
  if (cues.length > 50_000) throw new VideoError('Quá nhiều câu phụ đề.');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = require('docx');
  const m = ['translated', 'source', 'bilingual'].includes(mode) ? mode : 'bilingual';
  const clean = (t) => String(t ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 5000);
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
  VideoError, LANG_CODES, VOICES, MEDIA_EXT, BLOCKED_MSG,
  parseVideoUrl, ytdlpBin, ytdlpExtra, run, youtubeError, probeYouTube, pickCaptionLang, probeMedia,
  videoSettings, currentPrices, usageCost, estimateVideoMicro, normalizeSourceLang, validateOptions,
  buildCues, cuesFromSegments, parseJson3, parseVtt, fixOverlaps, planParts, cueGaps, joinWord,
  readMultipart, precheckCreate, createVideoJob, estimate, getVideoJob, getVideoJobForUser, jobView, listVideos, partsOf,
  ackPart, ackAll, finalizeFiles, ensureFull, fileResponse, mediaResponse, exportDocx, uploadTmpDir, fullPath, partPath, clock,
};

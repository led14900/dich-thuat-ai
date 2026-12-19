/**
 * Hàm thuần cho Thuyết minh video: dựng .srt/.vtt, tìm câu đang chạy, tính tốc độ đọc, xử lý phần (cuốn chiếu).
 * Không đụng DOM/IndexedDB để test được bằng node --test (web/test/video-ui.test.js).
 *
 * Cue: { i, part?, start, end, text, translated } — start/end là giây (số thực) tính từ đầu video.
 */

// ── Thời gian ───────────────────────────────────────────────────────────────

function splitTime(sec) {
  const ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  return { h: Math.floor(ms / 3600000), m: Math.floor(ms / 60000) % 60, s: Math.floor(ms / 1000) % 60, ms: ms % 1000 };
}
const p2 = (n) => String(n).padStart(2, '0');
const p3 = (n) => String(n).padStart(3, '0');

/** 3723.5 → "01:02:03,500" (SRT). */
export function srtTime(sec) {
  const { h, m, s, ms } = splitTime(sec);
  return `${p2(h)}:${p2(m)}:${p2(s)},${p3(ms)}`;
}
/** 3723.5 → "01:02:03.500" (WebVTT). */
export function vttTime(sec) {
  return srtTime(sec).replace(',', '.');
}
/** Đồng hồ gọn để hiện: 75 → "1:15", 3723 → "1:02:03". */
export function clock(sec) {
  const { h, m, s } = splitTime(Math.floor(Math.max(0, Number(sec) || 0)));
  return h ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`;
}

// ── Cue ─────────────────────────────────────────────────────────────────────

/** Lọc cue hỏng, sắp theo thời gian, đảm bảo end > start. */
export function normalizeCues(cues) {
  return (Array.isArray(cues) ? cues : [])
    .filter((c) => c && Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)))
    .map((c) => {
      const start = Math.max(0, Number(c.start));
      return { ...c, start, end: Math.max(start + 0.2, Number(c.end)), text: String(c.text ?? ''), translated: String(c.translated ?? '') };
    })
    .sort((a, b) => a.start - b.start || (a.i ?? 0) - (b.i ?? 0));
}

/** Gộp cue mới (phần vừa xong) vào danh sách đang có; cue trùng (cùng phần + số thứ tự) lấy bản mới. */
export function mergeCues(have, incoming) {
  const key = (c) => `${c.part ?? 0}:${c.i ?? c.start}`;
  const map = new Map();
  for (const c of have || []) map.set(key(c), c);
  for (const c of incoming || []) map.set(key(c), c);
  return normalizeCues([...map.values()]);
}

/** Chữ một dòng phụ đề: bỏ xuống dòng và "-->" (làm hỏng file SRT/VTT). */
function clean(s) {
  return String(s || '').replace(/-->/g, '→').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/** WebVTT coi < và & là thẻ/thực thể: thoát để hiện đúng chữ gốc. */
const vttText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Các dòng của một cue theo kiểu: 'translated' (bản dịch), 'bilingual' (bản dịch + lời gốc), 'original'. */
export function cueLines(cue, mode = 'translated') {
  const tr = clean(cue.translated), src = clean(cue.text);
  if (mode === 'original') return src ? [src] : [];
  if (mode === 'bilingual') return [tr, src].filter(Boolean).filter((x, k, a) => k === 0 || x !== a[0]);
  return [tr || src].filter(Boolean);
}

export function buildSrt(cues, mode = 'translated') {
  const out = [];
  let n = 0;
  for (const c of normalizeCues(cues)) {
    const lines = cueLines(c, mode);
    if (!lines.length) continue;
    out.push(`${++n}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${lines.join('\n')}\n`);
  }
  return out.join('\n');
}

export function buildVtt(cues, mode = 'translated') {
  const out = ['WEBVTT', ''];
  for (const c of normalizeCues(cues)) {
    const lines = cueLines(c, mode);
    if (!lines.length) continue;
    out.push(`${vttTime(c.start)} --> ${vttTime(c.end)}\n${lines.map(vttText).join('\n')}\n`);
  }
  return out.join('\n');
}

/**
 * Vị trí cue cuối cùng đã bắt đầu tại thời điểm t (tìm nhị phân, cues đã sắp xếp). -1 nếu chưa tới cue nào.
 */
export function lastStartedIndex(cues, t) {
  let lo = 0, hi = (cues?.length || 0) - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Cue đang hiện tại thời điểm t (start ≤ t < end), -1 nếu đang khoảng lặng. */
export function activeCueIndex(cues, t) {
  const k = lastStartedIndex(cues, t);
  return k >= 0 && t < cues[k].end ? k : -1;
}

// ── Giọng đọc trình duyệt ───────────────────────────────────────────────────

/** Tên ngôn ngữ (danh sách LANGUAGES của máy chủ) → mã giọng đọc. */
export const SPEECH_LANG = {
  Vietnamese: 'vi-VN', English: 'en-US', 'Chinese (Simplified)': 'zh-CN', 'Chinese (Traditional)': 'zh-TW',
  Japanese: 'ja-JP', Korean: 'ko-KR', French: 'fr-FR', German: 'de-DE', Spanish: 'es-ES', Russian: 'ru-RU',
  Thai: 'th-TH', Indonesian: 'id-ID', Lao: 'lo-LA', Khmer: 'km-KH', Portuguese: 'pt-BR', Italian: 'it-IT',
  Arabic: 'ar-SA', Hindi: 'hi-IN',
};
export const speechLang = (target) => SPEECH_LANG[target] || 'vi-VN';

// Ký tự đọc được mỗi giây ở tốc độ 1.0 (ước lượng): chữ tượng hình ít ký tự hơn cho cùng lượng lời.
const CPS = { zh: 5.5, ja: 7, ko: 7, th: 12 };
export const MIN_RATE = 1;
export const MAX_RATE = 1.7;

/** Tốc độ đọc để câu vừa khe thời gian còn lại (giây), giới hạn 1.0–1.7. */
export function speechRate(text, seconds, lang = 'vi-VN') {
  const n = String(text || '').replace(/\s+/g, ' ').trim().length;
  const sec = Number(seconds);
  if (!n || !(sec > 0)) return MIN_RATE;
  const cps = CPS[String(lang).slice(0, 2).toLowerCase()] || 14;
  const need = n / cps / sec;
  return Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, need)) * 100) / 100;
}

/**
 * Câu nên đọc tiếp tại thời điểm t: câu mới nhất đã bắt đầu mà chưa đọc (sau lastSpoken) và chưa hết giờ.
 * Câu đã qua hết khe thời gian thì bỏ (đang chậm thì đuổi kịp video, không đọc dồn).
 * → vị trí cue, hoặc -1.
 */
export function nextSpeechIndex(cues, t, lastSpoken = -1, slack = 0.25) {
  const k = lastStartedIndex(cues, t);
  if (k <= lastSpoken || k < 0) return -1;
  return t < cues[k].end - slack ? k : -1;
}

/** Âm thanh thuyết minh lệch hình quá ngưỡng thì tua lại cho khớp. */
export const SYNC_TOLERANCE = 0.3;
export function needsResync(playerTime, audioTime, tolerance = SYNC_TOLERANCE) {
  return Math.abs((Number(playerTime) || 0) - (Number(audioTime) || 0)) > tolerance;
}

// ── Phần (xử lý cuốn chiếu) ─────────────────────────────────────────────────

/** Phần đã có kết quả (xong hoặc lỗi hẳn) — trình phát chạy qua được. */
export const partSettled = (p) => p && (p.status === 'done' || p.status === 'failed');

/**
 * Xem được tới giây nào: hết phần liên tục cuối cùng đã xong tính từ phần 0.
 * Không có danh sách phần (job một khối) mà đã xong thì là cả video.
 */
export function readyUntil(parts, complete = false) {
  if (!Array.isArray(parts) || !parts.length) return complete ? Infinity : 0;
  const sorted = [...parts].sort((a, b) => a.n - b.n);
  let until = 0;
  for (const p of sorted) {
    if (!partSettled(p)) break;
    until = Number(p.end) || until;
  }
  if (sorted.every(partSettled)) return Infinity;
  return until;
}

/** Phần chứa thời điểm t (theo start ≤ t < end); quá cuối thì phần cuối. */
export function partAt(parts, t) {
  if (!Array.isArray(parts) || !parts.length) return null;
  const sorted = [...parts].sort((a, b) => a.n - b.n);
  for (const p of sorted) if (t >= p.start && t < p.end) return p;
  return t >= sorted[sorted.length - 1].end ? sorted[sorted.length - 1] : sorted[0];
}

/** Tóm tắt tiến độ theo phần: { total, done, failed, running: [n...] }. */
export function partsSummary(parts) {
  const list = Array.isArray(parts) ? parts : [];
  return {
    total: list.length,
    done: list.filter((p) => p.status === 'done').length,
    failed: list.filter((p) => p.status === 'failed').length,
    running: list.filter((p) => p.status === 'running').map((p) => p.n),
  };
}

/**
 * Ước lượng số phút còn chờ tới khi thời điểm t có kết quả.
 * Thời gian xử lý một phần tỉ lệ với độ dài phần: giọng AI (đọc + ghép video) chậm hơn nhiều so với chỉ phụ đề.
 * Máy chủ làm 2 phần song song.
 */
export function waitMinutes(parts, t, voice = 'browser') {
  const all = Array.isArray(parts) ? parts : [];
  const list = all.filter((p) => !partSettled(p) && p.start <= t);
  const partSec = all.length ? Math.max(30, all[0].end - all[0].start) : 300;
  const each = Math.max(45, partSec * (voice === 'ai' ? 0.6 : 0.25));
  return Math.max(1, Math.ceil((Math.ceil(list.length / 2) * each) / 60));
}

/** Phần đã xong trên máy chủ mà trình duyệt chưa lưu. */
export function unsavedParts(serverParts, localParts) {
  const saved = new Set((localParts || []).filter((p) => p.saved).map((p) => p.n));
  return (serverParts || []).filter((p) => p.status === 'done' && !saved.has(p.n)).sort((a, b) => a.n - b.n);
}

// ── Nguồn video ─────────────────────────────────────────────────────────────

/** Lấy mã video YouTube (11 ký tự) từ link dán vào; null nếu không phải link YouTube. */
export function parseYouTubeId(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const ok = (id) => (/^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.split('/')[1]);
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
  const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
  return m ? ok(m[1]) : null;
}

/** Link dịch vụ phim có DRM (không hỗ trợ): gợi ý dùng Dịch Cabin âm thanh tab. */
const DRM_HOSTS = ['netflix.com', 'disneyplus.com', 'primevideo.com', 'amazon.com', 'hbomax.com', 'max.com', 'tv.apple.com',
  'hulu.com', 'fptplay.vn', 'vieon.vn', 'galaxyplay.vn', 'tv360.vn', 'iq.com', 'wetv.vip', 'viu.com'];
export function isDrmUrl(input) {
  const s = String(input || '').trim();
  if (!s) return false;
  let host = '';
  try { host = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase(); } catch { return false; }
  return DRM_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Tên file an toàn từ tiêu đề video. */
export function fileBase(title, fallback = 'video') {
  const s = String(title || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || fallback;
}

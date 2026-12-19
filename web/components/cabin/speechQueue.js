/**
 * Hàng chờ giọng đọc có giới hạn độ trễ (thuần JS, test bằng node --test).
 *
 * Lời nói liền mạch (video, cuộc họp) ra nhanh hơn tốc độ đọc bản dịch, nên đọc hết mọi thứ thì giọng
 * trễ dần không giới hạn. Hàng chờ này:
 * - tách bản dịch dài theo câu, rồi theo vế, để bỏ bớt được từng phần nhỏ;
 * - bỏ phần đã chờ quá maxLag nếu có phần khác chờ sau nó (chữ vẫn hiện trên phụ đề); phần cuối cùng
 *   được giữ tối đa staleAlone; hàng chờ có giới hạn cứng MAX_ITEMS phòng khi giọng đọc bị kẹt;
 * - tăng tốc độ đọc theo lượng chữ đang chờ và thời gian đã chờ, trong khoảng [baseRate, maxRate].
 */
const PIECE = 120;          // phần dài hơn mức này thì tách tiếp ở dấu phẩy, rồi ở khoảng trắng
const MAX_ITEMS = 40;
// Hết câu: dấu chấm/hỏi/than (kèm ngoặc, nháy) rồi tới dấu cách (không cắt số thập phân "3.5"),
// hoặc dấu câu chữ Hán. Không dùng lookbehind để chạy được trên Safari cũ.
const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+|[。！？]+/gu;
const CLAUSE_MARK = /[,;:，；：]/u;
const DIGIT = /\d/u;

function sentences(clean) {
  const out = [];
  let from = 0;
  for (const m of clean.matchAll(SENTENCE_END)) {
    const to = m.index + m[0].length;
    out.push(clean.slice(from, to));
    from = to;
  }
  out.push(clean.slice(from));
  return out;
}

/** Tách theo vế ở dấu phẩy/chấm phẩy/hai chấm, trừ dấu nằm giữa hai chữ số ("3,5", "12:30"). */
function clauses(s) {
  const out = [];
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    buf += s[i];
    if (CLAUSE_MARK.test(s[i]) && !(DIGIT.test(s[i - 1] || '') && DIGIT.test(s[i + 1] || ''))) {
      while (s[i + 1] === ' ') buf += s[++i];
      out.push(buf);
      buf = '';
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** Vế vẫn quá dài: cắt ở khoảng trắng gần PIECE nhất (không có khoảng trắng thì cắt cứng). */
function hardSplit(s) {
  const out = [];
  let rest = s;
  while (rest.length > PIECE) {
    let cut = rest.lastIndexOf(' ', PIECE);
    if (cut < PIECE / 2) cut = PIECE;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^ +/, '');
  }
  if (rest) out.push(rest);
  return out;
}

function split(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out = [];
  for (const sentence of sentences(clean)) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length <= PIECE) { out.push(s); continue; }
    // Câu dài: gom các vế thành phần không quá PIECE ký tự.
    let buf = '';
    for (const clause of clauses(s).flatMap(hardSplit)) {
      if (buf && (buf + clause).length > PIECE) { out.push(buf.trim()); buf = ''; }
      buf += clause;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  // Mảnh quá ngắn (vd. "Vâng.") gộp vào phần trước cho giọng đọc liền mạch.
  const merged = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last !== undefined && p.length < 12 && last.length + p.length < PIECE) {
      merged[merged.length - 1] += /[。！？，；：]$/u.test(last) ? p : ` ${p}`;
    }
    else merged.push(p);
  }
  return merged;
}

export function createSpeechQueue({ maxLag = 6000, staleAlone = 12000, baseRate = 1.1, maxRate = 1.8 } = {}) {
  const items = [];

  function push(text, now) {
    for (const t of split(text)) items.push({ text: t, at: now });
    // Giọng đọc bị kẹt (không có sự kiện end): bỏ phần quá cũ ngay khi nhận thêm, và giữ giới hạn cứng.
    while (items.length > 1 && now - items[0].at > maxLag) items.shift();
    if (items.length > MAX_ITEMS) items.splice(0, items.length - MAX_ITEMS);
  }

  /** Phần kế tiếp cần đọc kèm tốc độ đọc, hoặc null. */
  function take(now) {
    // Bỏ phần quá cũ khi đã có phần mới hơn chờ sau nó.
    while (items.length > 1 && now - items[0].at > maxLag) items.shift();
    // Chỉ còn một phần mà cũng đã quá cũ (giọng bận rất lâu): bỏ luôn.
    if (items.length === 1 && now - items[0].at > staleAlone) items.shift();
    const item = items.shift();
    if (!item) return null;
    const lag = now - item.at;
    const backlog = item.text.length + items.reduce((n, x) => n + x.text.length, 0);
    const rate = baseRate + backlog / 250 * 0.3 + Math.max(0, lag - 2000) / 10000;
    return { text: item.text, lag, rate: Math.round(Math.min(maxRate, Math.max(baseRate, rate)) * 100) / 100 };
  }

  function clear() {
    items.length = 0;
  }

  return { push, take, clear, size: () => items.length };
}

export { split as splitSpeech };

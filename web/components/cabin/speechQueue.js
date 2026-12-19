/**
 * Hàng chờ giọng đọc có giới hạn độ trễ (thuần JS, test bằng node --test).
 *
 * Lời nói liền mạch (video, cuộc họp) ra nhanh hơn tốc độ đọc bản dịch, nên đọc hết mọi thứ thì giọng
 * trễ dần không giới hạn. Hàng chờ này:
 * - tách bản dịch dài theo câu, rồi theo vế, để bỏ bớt được từng phần nhỏ;
 * - bỏ phần đã chờ quá maxLag (chữ vẫn hiện trên phụ đề), luôn giữ phần mới nhất;
 * - tăng tốc độ đọc theo lượng chữ đang chờ và thời gian đã chờ, trong khoảng [baseRate, maxRate].
 */
const PIECE = 120;          // phần dài hơn mức này thì tách tiếp ở dấu phẩy
// Hết câu: dấu chấm/hỏi/than rồi tới dấu cách (không cắt số thập phân "3.5"), hoặc dấu câu chữ Hán.
const SENTENCE_BREAK = /(?<=[.!?…]["'”’)\]]*)\s+|(?<=[。！？])/u;
const CLAUSE = /[^,;:，；：]+(?:[,;:，；：]+|$)\s*/gu;

function split(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out = [];
  for (const sentence of clean.split(SENTENCE_BREAK)) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length <= PIECE) { out.push(s); continue; }
    // Câu dài: gom các vế thành phần không quá PIECE ký tự.
    let buf = '';
    for (const clause of s.match(CLAUSE) || [s]) {
      if (buf && (buf + clause).length > PIECE) { out.push(buf.trim()); buf = ''; }
      buf += clause;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  // Mảnh quá ngắn (vd. "Vâng.") gộp vào phần trước cho giọng đọc liền mạch.
  const merged = [];
  for (const p of out) {
    if (merged.length && p.length < 12 && merged.at(-1).length + p.length < PIECE) {
      merged[merged.length - 1] += /[。！？，；：]$/u.test(merged.at(-1)) ? p : ` ${p}`;
    }
    else merged.push(p);
  }
  return merged;
}

export function createSpeechQueue({ maxLag = 6000, staleAlone = 12000, baseRate = 1.1, maxRate = 1.8 } = {}) {
  const items = [];

  function push(text, now) {
    for (const t of split(text)) items.push({ text: t, at: now });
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

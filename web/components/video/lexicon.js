'use client';
/**
 * Từ điển cách đọc của người dùng (Giọng Việt tự nhiên VieNeu): [{term, say}], lưu ở trình duyệt (localStorage),
 * gửi kèm mỗi job. Máy chủ chỉ giữ tới khi job xong.
 */
const MAX = 500;
const key = (userId) => `dichai-lexicon-u${userId || 0}`;

export function cleanLexicon(list) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const term = String(x?.term ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const say = String(x?.say ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!term || !say || term === say || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push({ term, say });
    if (out.length >= MAX) break;
  }
  return out;
}

export function loadLexicon(userId) {
  try { return cleanLexicon(JSON.parse(localStorage.getItem(key(userId)) || '[]')); } catch { return []; }
}

export function saveLexicon(userId, list) {
  const clean = cleanLexicon(list);
  try { localStorage.setItem(key(userId), JSON.stringify(clean)); } catch { /* hết chỗ hoặc chế độ riêng tư */ }
  return clean;
}

/** Thêm/ghi đè các mục (mục mới thắng), mục mới lên đầu. */
export function mergeLexicon(userId, items) {
  const cur = loadLexicon(userId);
  const add = cleanLexicon(items);
  const keys = new Set(add.map(x => x.term.toLowerCase()));
  return saveLexicon(userId, [...add, ...cur.filter(x => !keys.has(x.term.toLowerCase()))]);
}

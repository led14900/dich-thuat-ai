'use client';
/**
 * Từ điển cách đọc của người dùng (Giọng Việt - VieNeu): [{term, say}], lưu ở trình duyệt (localStorage),
 * gửi kèm mỗi job. Máy chủ chỉ giữ tới khi job xong.
 */
const MAX = 500;
/** Khoá so khớp (trùng server/video.js readingKey): chữ viết tắt toàn chữ hoa phân biệt hoa thường. */
export const readingKey = (t) => (/\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t) ? t : t.toLowerCase());
const key = (userId) => `dichai-lexicon-u${userId || 0}`;

export function cleanLexicon(list) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    // NFC như máy chủ; cắt rồi mới trim để dọn lại lần nữa vẫn ra đúng kết quả cũ
    const term = String(x?.term ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
    const say = String(x?.say ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
    if (!term || !say || term === say || seen.has(readingKey(term))) continue;
    seen.add(readingKey(term));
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
  const keys = new Set(add.map(x => readingKey(x.term)));
  return saveLexicon(userId, [...add, ...cur.filter(x => !keys.has(readingKey(x.term)))]);
}

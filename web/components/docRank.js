/**
 * So hai bản dịch lưu trong trình duyệt của cùng một tài liệu (localDocs). units_done của máy chủ đếm cả
 * phần dịch lỗi, nên bản "failed 2/2" và bản "done 2/2" có cùng units_done: so theo số phần dịch XONG,
 * bằng nhau thì bản đã hoàn tất thắng.
 */
export function doneUnits(doc) {
  return Array.isArray(doc?.units) ? doc.units.filter(u => u?.status === 'done').length : Number(doc?.units_done) || 0;
}

/** true nếu nên ghi `next` đè lên `cur` (cur trống thì luôn ghi). */
export function shouldReplaceDoc(cur, next) {
  if (!cur) return true;
  const a = doneUnits(cur), b = doneUnits(next);
  if (a !== b) return b > a;
  return !(cur.status === 'done' && next.status !== 'done');
}

/** Bản lưu đủ để thay bản trên máy chủ (job đã xong): trạng thái done và mọi phần đều dịch xong. */
export function isCompleteDoc(doc) {
  return doc?.status === 'done' && Array.isArray(doc.units) && doc.units.length > 0 && doc.units.every(u => u?.status === 'done');
}

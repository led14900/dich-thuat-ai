/**
 * Đọc phần chữ AI đang trả về (chưa trọn) để hiện dần lên trang.
 * Model trả: chế độ sạch  → <translation>…</translation>
 *            song ngữ     → <t id="N">…</t> (N: số khối; app tự ghép nguyên văn khi trang xong)
 *            kiểu cũ      → <section><original>…</original><translation>…</translation></section>…
 * Thẻ có thể đang bị cắt dở ở cuối (VD "</transl") nên cắt bỏ phần thẻ chưa đóng.
 */
// Chỉ cắt khi đuôi là phần đầu của một thẻ giao thức (VD "<sec", "</transl"); "x <y" thì giữ.
const TAGS = ['section', 'original', 'translation'];
const stripTail = (t) => {
  const m = t.match(/<\/?([a-z]*)$/i);
  if (!m) return t;
  const part = m[1].toLowerCase();
  return TAGS.some(tag => tag.startsWith(part)) ? t.slice(0, m.index) : t;
};

// Tìm thẻ bằng regex không phân biệt hoa thường ngay trên chuỗi gốc: toLowerCase() cả chuỗi có thể đổi độ dài
// (VD chữ "İ"), làm lệch vị trí cắt.
function between(block, tag) {
  const open = new RegExp(`<${tag}>`, 'i').exec(block);
  if (!open) return null;
  const from = open.index + open[0].length;
  const closeRe = new RegExp(`</${tag}>`, 'ig');
  closeRe.lastIndex = from;
  const close = closeRe.exec(block);
  if (close) return { text: block.slice(from, close.index).trim(), closed: true };
  return { text: stripTail(block.slice(from)).trim(), closed: false };
}

/** → { sections: [{ original, translation, done }] } hoặc { text } (chế độ sạch / trích xuất trang). */
export function parseLive(raw, stage) {
  const t = raw || '';
  if (stage === 'translate' && /^\s*(?:```\w*\s*)?<t\s+id\s*=\s*"?\d+"?\s*>/i.test(t)) {
    const sections = t.split(/<t\s+id\s*=\s*"?\d+"?\s*>/i).slice(1).map((b) => {
      const parts = b.split(/<\/t>/i);
      const done = parts.length > 1;
      return { original: '', translation: (done ? parts.slice(0, -1).join('</t>') : b.replace(/<\/?t?(?:\s[^<>]*)?$/i, '')).trim(), done };
    }).filter((s) => s.translation);
    return { sections };
  }
  // Song ngữ khi <section> đi liền <original> (đúng giao thức), không chỉ vì tài liệu tự có chữ "<section>":
  // chế độ sạch dịch tài liệu HTML có thẻ đó thì vẫn hiện chữ, không ra khung trống.
  if (stage === 'translate' && /<section>\s*<original>/i.test(t)) {
    const sections = t.split(/<section>(?=\s*<original>)/i).slice(1).map((b) => {
      const o = between(b, 'original');
      const tr = between(b, 'translation');
      // Model giờ chỉ ghi SỐ khối trong <original> (app tự ghép nguyên văn khi trang xong, xem
      // lib/providers/translate-utils.js): lúc đang chạy chưa có nguyên văn, cột gốc để trống thay vì hiện "1", "2".
      const orig = o?.text || '';
      return { original: /^\s*\d+\s*$/.test(orig) ? '' : orig, translation: tr?.text || '', done: !!tr?.closed };
    }).filter((s) => s.original || s.translation);
    return { sections };
  }
  const tr = between(t, 'translation');
  if (tr) return { text: tr.text };
  // Chưa thấy thẻ nào: đang trích xuất trang (Markdown thuần) hoặc model chưa mở thẻ.
  return { text: stripTail(t.replace(/<\/?(translation|section|original)>/gi, '')).trim() };
}

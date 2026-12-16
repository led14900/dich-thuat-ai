/**
 * Đọc phần chữ AI đang trả về (chưa trọn) để hiện dần lên trang.
 * Model trả: chế độ sạch  → <translation>…</translation>
 *            song ngữ     → <section><original>…</original><translation>…</translation></section>…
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

function between(block, tag) {
  const lower = block.toLowerCase();
  const open = lower.indexOf(`<${tag}>`);
  if (open < 0) return null;
  const from = open + tag.length + 2;
  const close = lower.indexOf(`</${tag}>`, from);
  if (close >= 0) return { text: block.slice(from, close).trim(), closed: true };
  return { text: stripTail(block.slice(from)).trim(), closed: false };
}

/** → { sections: [{ original, translation, done }] } hoặc { text } (chế độ sạch / trích xuất trang). */
export function parseLive(raw, stage) {
  const t = raw || '';
  if (stage === 'translate' && /<section>/i.test(t)) {
    const sections = t.split(/<section>/i).slice(1).map((b) => {
      const o = between(b, 'original');
      const tr = between(b, 'translation');
      return { original: o?.text || '', translation: tr?.text || '', done: !!tr?.closed };
    }).filter((s) => s.original || s.translation);
    return { sections };
  }
  const tr = between(t, 'translation');
  if (tr) return { text: tr.text };
  // Chưa thấy thẻ nào: đang trích xuất trang (Markdown thuần) hoặc model chưa mở thẻ.
  return { text: stripTail(t.replace(/<\/?(translation|section|original)>/gi, '')).trim() };
}

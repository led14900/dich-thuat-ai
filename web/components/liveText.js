/**
 * Đọc phần chữ AI đang trả về (chưa trọn) để hiện dần lên trang.
 * Model trả: chế độ sạch  → <translation>…</translation>
 *            song ngữ     → <section><original>…</original><translation>…</translation></section>…
 * Thẻ có thể đang bị cắt dở ở cuối (VD "</transl") nên cắt bỏ phần thẻ chưa đóng.
 */
const stripTail = (t) => t.replace(/<\/?[a-z]*$/i, '');

function between(block, tag) {
  const open = block.indexOf(`<${tag}>`);
  if (open < 0) return null;
  const from = open + tag.length + 2;
  const close = block.indexOf(`</${tag}>`, from);
  return { text: stripTail(close < 0 ? block.slice(from) : block.slice(from, close)).trim(), closed: close >= 0 };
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

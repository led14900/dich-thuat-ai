/**
 * Tên file tải về: "<tên gốc bỏ đuôi> - <ngôn ngữ>.<đuôi>", tối đa 80 ký tự cho phần tên gốc.
 * Cắt theo ký tự (code point), không theo đơn vị UTF-16: cắt đôi cặp surrogate (VD chữ Hán mở rộng 𠀀)
 * làm encodeURIComponent ném lỗi "URI malformed".
 */
function downloadName(fileName, targetLang, format) {
  const cleaned = String(fileName || 'ban-dich').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _.-]/gu, '')
    .trim().replace(/^\.+|\.+$/g, '');
  const base = Array.from(cleaned).slice(0, 80).join('').trim() || 'ban-dich';
  return `${base} - ${String(targetLang || '').toWellFormed()}.${format}`;
}

/** Header Content-Disposition có tên ASCII dự phòng và tên UTF-8 đầy đủ. */
function contentDisposition(name, fallback) {
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name.toWellFormed())}`;
}

module.exports = { downloadName, contentDisposition };

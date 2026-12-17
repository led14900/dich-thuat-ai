/**
 * history-format.js — dữ liệu bản dịch lưu trong Lịch sử.
 *
 * Trước đây Lịch sử chỉ lưu MỘT chuỗi Markdown ghép từ mọi trang: cặp gốc–dịch
 * bị trộn thành đoạn thường (bản dịch bọc *...*), các trang nối bằng dòng
 * "---". Lúc xuất Word từ Lịch sử phải đoán lại ranh giới trang bằng regex (dễ
 * nhầm với đường kẻ thật trong nội dung) và mất hẳn cấu trúc cặp gốc–dịch, nên
 * file Word từ Lịch sử khác file Word xuất ngay sau khi dịch.
 *
 * Từ nay Lịch sử lưu một phong bì JSON có phiên bản, giữ nguyên danh sách
 * trang như lúc dịch (số trang gốc, markdown, bilingualSections) — đúng dữ liệu
 * mà nút "Lưu file Word" ngay sau khi dịch dùng. Mục cũ (chuỗi Markdown thuần)
 * vẫn đọc được: decode() nhận ra và dùng lại cách tách cũ.
 *
 * Dùng được cả trong renderer (window.HistoryFormat) lẫn Node (require) để
 * kiểm thử.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HistoryFormat = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const FORMAT = 'ai-translate-history';
  const VERSION = 2;
  // Phong bì luôn bắt đầu đúng chuỗi này (JSON.stringify giữ thứ tự khoá), nên
  // không phải thử JSON.parse cả bản dịch Markdown cũ chỉ để biết nó là gì.
  const PREFIX = `{"format":"${FORMAT}"`;

  /** Trang có cặp gốc–dịch thật sự dùng được không (mảng rỗng vẫn là truthy). */
  function hasBilingualSections(r) {
    return Array.isArray(r?.bilingualSections)
      && r.bilingualSections.some(sec => sec && (sec.original?.trim() || sec.translation?.trim()));
  }

  /**
   * In nghiêng phần dịch của cặp gốc–dịch. Bọc cả khối bằng *...* thì vỡ khi
   * bản dịch có nhiều đoạn, tiêu đề, danh sách hay bảng (dấu * hiện trần).
   * Chỉ bọc từng đoạn văn thường; khối có cấu trúc Markdown giữ nguyên.
   */
  function italicizeTranslation(text) {
    return String(text).split(/\n{2,}/).map(para => {
      const t = para.trim();
      if (!t) return para;
      // Tiêu đề, danh sách, trích dẫn, bảng, khối code, đường kẻ, công thức
      // khối, hoặc đã có dấu * / _ ở hai đầu: để nguyên.
      if (/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|\$\$|---|\*\*\*|___)/m.test(t)) return para;
      if (/^[*_]|[*_]$/.test(t)) return para;
      return `*${t}*`;
    }).join('\n\n');
  }

  /**
   * Ghép các trang đã xong thành một văn bản Markdown (xem trước, xuất .md).
   * Trang lỗi / bị bỏ qua không có mặt.
   */
  function buildFullMarkdown(results) {
    const parts = [];
    for (const r of results || []) {
      if (!r || r.skipped || r.error) continue;
      // Mảng rỗng vẫn là truthy: trước đây đi vào nhánh này, không ghi gì và
      // bỏ luôn r.markdown dự phòng, nên trang biến mất khỏi Lịch sử.
      if (hasBilingualSections(r)) {
        for (const sec of r.bilingualSections) {
          if (!sec) continue;
          if (sec.original) parts.push(`${sec.original}\n\n`);
          if (sec.translation) parts.push(`${italicizeTranslation(sec.translation)}\n\n`);
        }
      } else {
        parts.push(`${r.markdown || ''}\n\n`);
      }
      parts.push('\n\n---\n\n');
    }
    // Bỏ dấu --- của khối cuối: để lại thì trang cuối có thêm một đường kẻ ngang
    // không ai đặt, và lúc tải lại từ Lịch sử nó dính vào cuối trang cuối.
    return parts.join('').replace(/\s*\n\s*---\s*$/, '').trim();
  }

  /** Chỉ giữ trường cần cho Word/Markdown, bỏ trạng thái tạm của lần chạy. */
  function cleanPage(r) {
    const page = { page: Number(r.page), markdown: typeof r.markdown === 'string' ? r.markdown : '' };
    if (hasBilingualSections(r)) {
      page.bilingualSections = r.bilingualSections
        .filter(sec => sec && typeof sec === 'object')
        .map(sec => ({ original: String(sec.original ?? ''), translation: String(sec.translation ?? '') }));
    }
    return page;
  }

  /**
   * Chuỗi lưu vào Lịch sử (markdownContent). Không có trang nào xong thì trả
   * '' như trước, để Lịch sử không giữ một phong bì rỗng.
   */
  function encode(results) {
    const pages = (results || [])
      .filter(r => r && !r.skipped && !r.error && Number.isFinite(Number(r.page)))
      .map(cleanPage);
    if (pages.length === 0) return '';
    return JSON.stringify({ format: FORMAT, version: VERSION, pages });
  }

  function parseEnvelope(raw) {
    if (typeof raw !== 'string' || !raw.startsWith(PREFIX)) return null;
    try {
      const obj = JSON.parse(raw);
      if (!obj || obj.format !== FORMAT || !Array.isArray(obj.pages)) return null;
      return obj;
    } catch {
      return null;
    }
  }

  /**
   * Cách tách của mục Lịch sử cũ (chuỗi Markdown thuần).
   *
   * buildFullMarkdown nối các trang bằng "\n\n\n\n---\n\n" (ít nhất 4 dấu xuống
   * dòng trước ---), còn đường kẻ --- NẰM TRONG nội dung một trang thường chỉ
   * có một dòng trống phía trước. Ưu tiên cách tách khớp với số trang đã lưu;
   * mục cũ không có pageNumbers thì dùng cách tách chặt nếu nó tách được,
   * không thì quay về cách cũ.
   */
  function splitLegacy(markdown, item = {}) {
    const savedPageNumbers = Array.isArray(item.pageNumbers) ? item.pageNumbers : null;
    // Xuống dòng kiểu Windows (\r\n) làm các regex dưới không khớp và cả tài
    // liệu dồn thành một trang.
    const normalized = String(markdown).replace(/\r\n?/g, '\n');
    const strictBlocks = normalized.split(/\n{4,}---\n+/);
    const looseBlocks = normalized.split(/\n+---\n+/);
    let blocks;
    if (savedPageNumbers) {
      blocks = strictBlocks.length === savedPageNumbers.length ? strictBlocks
        : (looseBlocks.length === savedPageNumbers.length ? looseBlocks : strictBlocks);
    } else if (Number(item.pagesProcessed) === 1) {
      // Tài liệu một trang: đường kẻ --- là nội dung, không phải chỗ ngắt trang.
      blocks = [normalized];
    } else {
      blocks = strictBlocks.length > 1 ? strictBlocks : looseBlocks;
    }
    // Số khối không khớp số trang đã lưu thì không ghép được chính xác: đánh số
    // tuần tự còn hơn gán nhầm số trang gốc cho khối khác.
    const numbersMatch = savedPageNumbers && savedPageNumbers.length === blocks.length;
    return blocks.map((pageMarkdown, index) => ({
      page: numbersMatch ? savedPageNumbers[index] : (index + 1),
      markdown: pageMarkdown.trim(),
    }));
  }

  /**
   * Đọc nội dung một mục Lịch sử.
   * @param {string} raw chuỗi history.getMarkdown trả về
   * @param {object} item mục Lịch sử (pageNumbers, pagesProcessed) — cho dữ liệu cũ
   * @returns {{pages: Array, markdown: string, structured: boolean}|null}
   */
  function decode(raw, item = {}) {
    if (typeof raw !== 'string' || !raw) return null;
    const env = parseEnvelope(raw);
    if (env) {
      const pages = env.pages
        .filter(p => p && Number.isFinite(Number(p.page)))
        .map(cleanPage)
        .sort((a, b) => a.page - b.page);
      return { pages, markdown: buildFullMarkdown(pages), structured: true };
    }
    return { pages: splitLegacy(raw, item), markdown: raw, structured: false };
  }

  return {
    FORMAT, VERSION,
    hasBilingualSections, italicizeTranslation, buildFullMarkdown,
    encode, decode, splitLegacy,
  };
});

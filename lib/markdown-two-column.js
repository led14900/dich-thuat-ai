/**
 * markdown-two-column.js (dùng chung: app desktop nạp bằng <script>, web require)
 *
 * Đổi bản dịch song ngữ thành bảng Markdown 2 cột khi xuất file .md.
 *
 * Chỉ chạy đúng lúc bấm "Xuất Markdown", từ danh sách trang có cặp gốc–dịch;
 * không ảnh hưởng dữ liệu đã lưu (Lịch sử dùng history-format.js).
 *
 * Bảng Markdown dán thẳng vào Excel, Google Sheets hay Notion vẫn ra 2 cột.
 */
(function (root, factory) {
  const api = factory();
  // Node (kiểm thử) dùng require; trong renderer là window.MarkdownTwoColumnExport.
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownTwoColumnExport = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {

  /**
   * Đoạn có khối không thể ép vào MỘT dòng của ô bảng: khối mã (```/~~~),
   * bảng Markdown con (dòng |...|) hay công thức khối $$...$$. Đổi xuống dòng
   * thành <br> thì các khối này vỡ hẳn (```python<br>... hay \| col \|<br>...)
   * và không trình xem Markdown nào hiện đúng.
   */
  function isComplexBlock(text) {
    const t = String(text ?? '');
    return /^\s*(```|~~~)/m.test(t)
      || /^\s*\|.*\|\s*$/m.test(t)
      // Bảng GFM không có | ở hai mép (`A | B` + `--- | ---`): nhận theo dòng phân cách.
      || /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/m.test(t)
      || /^\s*\$\$/m.test(t);
  }

  /**
   * @param {Array<{page, bilingualSections, markdown, skipped, error}>} results
   * @param {string} targetLang tên cột phải
   * @returns {string} markdown có bảng 2 cột, mỗi trang gốc một bảng
   */
  function build(results, targetLang) {
    const out = [];

    for (const r of results || []) {
      if (!r || r.skipped || r.error) continue;

      const sections = (r.bilingualSections || []).filter(
        sec => sec && (sec.original?.trim() || sec.translation?.trim())
      );

      out.push(`## Trang ${r.page}\n`);

      if (sections.length === 0) {
        // Trang không có cặp gốc–dịch (chế độ chỉ bản dịch, hoặc model trả về
        // sai cấu trúc): ghi thẳng, thà mất bố cục còn hơn mất nội dung.
        out.push(`${(r.markdown || '').trim()}\n`);
        continue;
      }

      out.push(buildTable(sections, targetLang));
      out.push('');
    }

    return out.join('\n').trim();
  }

  /**
   * Bảng 2 cột cho một trang: cặp có khối mã / bảng con / $$ được tách ra ngoài bảng (giữ nguyên Markdown).
   * @param {Array<{original, translation}>} sections
   * @param {string} [targetLang] tiêu đề cột bản dịch
   * @param {{source?: string, target?: string}} [labels] nhãn theo ngôn ngữ đích (web); mặc định tiếng Việt
   */
  function buildTable(sections, targetLang, labels = {}) {
    const out = [];
    const source = labels.source || 'Bản gốc';
    const target = targetLang || labels.target || 'Bản dịch';
    const rightTitle = escapeCell(target);
    let tableOpen = false;
    for (const sec of sections) {
      if (isComplexBlock(sec.original) || isComplexBlock(sec.translation)) {
        // Tách cặp này ra khỏi bảng, giữ nguyên Markdown của nó (gốc rồi
        // dịch), rồi mở bảng mới cho các cặp sau.
        if (tableOpen) { out.push(''); tableOpen = false; }
        const orig = String(sec.original ?? '').trim();
        const trans = String(sec.translation ?? '').trim();
        if (orig) out.push(`**${source}:**\n`, orig, '');
        if (trans) out.push(`**${target}:**\n`, trans, '');
        continue;
      }
      if (!tableOpen) {
        out.push(`| ${source} | ${rightTitle} |`);
        out.push('| --- | --- |');
        tableOpen = true;
      }
      out.push(`| ${escapeCell(sec.original)} | ${escapeCell(sec.translation)} |`);
    }
    return out.join('\n').trim();
  }

  /**
   * Một ô bảng Markdown phải nằm gọn trên một dòng.
   *
   * Xuống dòng thật sẽ cắt bảng làm đôi, còn dấu `|` trong nội dung sẽ tạo thêm
   * cột ma khiến các hàng lệch nhau.
   */
  function escapeCell(text) {
    // trim TRƯỚC khi đổi xuống dòng thành <br>: trim sau thì xuống dòng ở đầu
    // /cuối đoạn đã thành <br> và không cắt được nữa.
    return String(text ?? '').trim()
      // Dấu `|` chỉ được coi là đã thoát khi đứng sau một số LẺ dấu `\`. Nội
      // dung đã có sẵn `\|` mà thoát thêm lần nữa thành `\\|` thì gạch chéo tự
      // thoát nhau và `|` lại thành dấu phân cột. Không thoát mọi `\` vì sẽ làm
      // hỏng công thức LaTeX.
      .replace(/(\\*)\|/g, (m, bs) => (bs.length % 2 === 0 ? `${bs}\\|` : m))
      .replace(/\r\n?/g, '\n')
      .replace(/\n{2,}/g, '<br><br>')
      .replace(/\n/g, '<br>');
  }

  return { build, buildTable, escapeCell, isComplexBlock };
});

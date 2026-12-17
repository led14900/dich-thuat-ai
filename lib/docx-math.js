/**
 * docx-math.js
 * Đổi công thức LaTeX thành phương trình Word thật (OMML), để file .docx không
 * còn ký tự `$`, `\frac`... mà hiện đúng công thức, bấm vào sửa được như gõ bằng
 * Insert → Equation.
 *
 * LaTeX → MathML (temml) → OMML (mathml2omml). Công thức nào không đổi được
 * (lệnh lạ, ngoặc lệch) thì in nguyên chuỗi LaTeX bằng font Cambria Math: thà
 * xấu còn hơn mất chữ.
 */
const { ImportedXmlComponent, TextRun, Paragraph, AlignmentType } = require('docx');

const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

let lib = null;
function load() {
  if (lib !== null) return lib;
  try {
    lib = { temml: require('temml'), mml2omml: require('mathml2omml').mml2omml };
  } catch (err) {
    lib = false; // thiếu thư viện (bản desktop cũ chưa cài): rơi về chữ thường
    // Báo một lần: không báo thì mọi công thức âm thầm thành LaTeX thô, rất khó
    // nhận ra là do đóng gói thiếu thư viện.
    console.warn('[docx-math] Không tải được temml/mathml2omml, công thức sẽ xuất dạng chữ thường:', err.message);
  }
  return lib;
}

// Đệm công thức trong lúc dựng MỘT tài liệu (cùng công thức lặp lại nhiều lần).
// DocxGenerator xoá đệm sau mỗi lần đóng gói, để nội dung tài liệu không nằm
// lại trong RAM của worker sau khi job xong.
const cache = new Map();
const CACHE_MAX = 500;

function clearMathCache() {
  cache.clear();
}

/** Chuỗi OMML `<m:oMath>…</m:oMath>`, hoặc null nếu không đổi được. */
function latexToOmml(latex) {
  const src = (latex || '').trim();
  if (!src) return null;
  if (cache.has(src)) return cache.get(src);
  const l = load();
  let out = null;
  if (l) {
    try {
      // mathml2omml giải mã &lt; &gt; &amp; rồi ghi thẳng ra XML không thoát lại,
      // nên `a < b`, `x & y`, khối cases làm hỏng file Word. Đổi chúng thành ký tự
      // giữ chỗ trước, chuyển xong mới trả lại dạng thực thể.
      const mml = l.temml.renderToString(src, { xml: true, throwOnError: true })
        .replace(/&lt;/g, '\uE010').replace(/&gt;/g, '\uE011').replace(/&amp;/g, '\uE012');
      out = l.mml2omml(mml)
        .replace(/\uE010/g, '&lt;').replace(/\uE011/g, '&gt;').replace(/\uE012/g, '&amp;');
      if (!/<m:oMath[\s>]/.test(out)) out = null;
      else ImportedXmlComponent.fromXmlString(out); // XML hỏng thì ném lỗi ngay ở đây
    } catch {
      out = null;
    }
  }
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(src, out);
  return out;
}

/**
 * Phần tử XML dựng từ chuỗi. ImportedXmlComponent.fromXmlString trả một lớp bọc KHÔNG tên (rootKey undefined)
 * chứa phần tử thật; chèn thẳng lớp bọc thì file Word có thẻ <undefined> quanh mỗi công thức: Word vẫn đọc,
 * nhưng LibreOffice, Google Docs, WPS, pandoc bỏ qua cả công thức. Lấy phần tử con thật ra.
 */
function xmlElement(xml) {
  const wrap = ImportedXmlComponent.fromXmlString(xml);
  return (wrap && wrap.rootKey === undefined && Array.isArray(wrap.root) && wrap.root[0]) || wrap;
}

function fallbackRun(latex, { size, bold, color } = {}) {
  return new TextRun({ text: latex, font: 'Cambria Math', size, bold, color, italics: false });
}

/** Công thức nằm trong dòng chữ. */
function inlineMath(latex, opts = {}) {
  const omml = latexToOmml(latex);
  return omml ? xmlElement(omml) : fallbackRun(latex, opts);
}

/** Công thức đứng riêng một dòng, căn giữa. */
function displayMathParagraph(latex, opts = {}) {
  const omml = latexToOmml(latex);
  if (!omml) {
    return new Paragraph({ alignment: AlignmentType.CENTER, children: [fallbackRun(latex, opts)] });
  }
  return new Paragraph({
    children: [xmlElement(`<m:oMathPara xmlns:m="${M_NS}">${omml}</m:oMathPara>`)],
  });
}

/**
 * Một run của markdown-parser → phần tử docx. Run công thức thành phương trình,
 * run chữ thường dựng TextRun bằng `makeText(run)` của nơi gọi.
 */
function runToDocx(run, makeText, opts = {}) {
  return run.math ? inlineMath(run.text, opts) : makeText(run);
}

module.exports = { latexToOmml, inlineMath, displayMathParagraph, runToDocx, clearMathCache };

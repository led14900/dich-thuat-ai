/**
 * markdown-parser.js
 * Parse Markdown text (from AI OCR output) into structured document data
 * ready for DOCX generation
 */

/**
 * Parse a Markdown string into an array of document elements
 *
 * @param {string} markdown
 * @returns {Array<DocElement>}
 *
 * DocElement types:
 *   { type: 'heading', level: 1-6, text: string, runs: Run[], quote?: boolean }  // text: chữ trần
 *   { type: 'paragraph', runs: Run[], quote?: boolean }      // quote: dòng trích dẫn `> …`
 *   { type: 'table', rows: Cell[][], quote?: boolean }      // Cell = { text, bold, runs: Run[] }
 *   { type: 'listItem', runs: Run[], indent: number, ordered: boolean,
 *     number?: number, numberText?: string, quote?: boolean }
 *   { type: 'blank' }
 *   { type: 'hr' }
 *   { type: 'image', alt: string }                        // alt: chữ trần, đã bỏ dấu Markdown
 *   { type: 'code', text: string }
 *   { type: 'math', latex: string }          // công thức đứng riêng: $$…$$ hoặc \[…\]
 *
 * Run = { text: string, bold: boolean, italic: boolean, code: boolean, strike?: boolean, math?: boolean }
 *   math: true nghĩa là text là chuỗi LaTeX của một công thức trong dòng ($…$ hoặc \(…\)).
 */
/**
 * Nhãn ảnh trong file xuất. Mặc định tiếng Việt (app desktop); docx-generator
 * đổi tạm theo ngôn ngữ đích bằng withImageLabels() quanh các lượt dựng đồng bộ.
 */
let IMAGE_LABEL = 'Hình ảnh';
let IMAGE_NONE = 'không có mô tả';

/** Chạy `fn` (đồng bộ) với nhãn ảnh khác, rồi trả nhãn cũ. */
function withImageLabels(labels, fn) {
  const prev = [IMAGE_LABEL, IMAGE_NONE];
  if (labels?.image) IMAGE_LABEL = labels.image;
  if (labels?.noDescription) IMAGE_NONE = labels.noDescription;
  try { return fn(); } finally { [IMAGE_LABEL, IMAGE_NONE] = prev; }
}

function parseMarkdown(markdown) {
  if (!markdown || markdown.trim() === '') return [];

  // \r\n (file Windows, một số model) để lại \r cuối dòng: lọt vào Word và làm
  // hỏng các phép so khớp `$` cuối dòng bên dưới.
  const lines = markdown.split(/\r?\n/);
  const elements = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // ── Blank line ─────────────────────────────────
    if (line.trim() === '') {
      elements.push({ type: 'blank' });
      i++;
      continue;
    }

    // ── Công thức đứng riêng: $$…$$ hoặc \[…\], có thể kéo dài nhiều dòng ──
    const mathBlock = readMathBlock(lines, i);
    if (mathBlock) {
      elements.push({ type: 'math', latex: mathBlock.latex });
      i = mathBlock.next;
      continue;
    }

    // ── Ảnh đứng riêng một dòng ───────────────────
    // docx-generator đã có sẵn nhánh vẽ chỗ dành cho ảnh, nhưng parser chưa bao
    // giờ tạo ra phần tử 'image' nên cú pháp `![alt](src)` lọt nguyên xi vào
    // file Word.
    const trimmedLine = line.trim();
    const imageLink = trimmedLine.startsWith('![') ? readLink(trimmedLine, 0) : null;
    if (imageLink && imageLink.bang && imageLink.end === trimmedLine.length) {
      // Mô tả ảnh cũng có thể chứa **, `…`: chỉ giữ chữ trần.
      const alt = parseInline(imageLink.label).map(r => r.text).join('').trim();
      elements.push({ type: 'image', alt: alt || IMAGE_NONE });
      i++;
      continue;
    }

    // ── Trích dẫn `> …` ───────────────────────────
    // Không có nhánh này thì dấu `>` lọt nguyên vào Word. Chính BaseProvider
    // cũng chèn cảnh báo "> ⚠️ **Trang này…**" khi trang bị cắt.
    // `>5 mg/L`, `> 5 mg/L`, `>=90%`: dấu so sánh của số liệu, không phải trích dẫn — giữ nguyên dấu `>`.
    // `> - Ý 1` vẫn là trích dẫn chứa danh sách; chỉ `>-5`, `> +3` (dấu đi liền số) mới là so sánh.
    const quoteMatch = line.match(/^\s{0,3}>(?!\s*(?:[=\d.,]|[+-]\d))\s?(.*)$/);
    if (quoteMatch) {
      const inner = quoteMatch[1].replace(/^(?:>\s?)+/, '').trim();
      // Hộp ghi chú hay có `> ### Lưu ý`, `> - Ý 1`, `> ---`: phân tích cấu trúc
      // khối của phần bên trong, không thì `###`, `-` lọt nguyên vào Word.
      if (inner) {
        for (const el of parseMarkdown(inner)) {
          if (el.type === 'blank') continue;
          elements.push(el.type === 'hr' || el.type === 'math' || el.type === 'code' ? el : { ...el, quote: true });
        }
      }
      i++;
      continue;
    }

    // ── Horizontal rule ───────────────────────────
    // Có thể có khoảng trắng giữa các dấu (`* * *`, `- - -`) như CommonMark;
    // thiếu nó thì `* * *` thành mục danh sách "* *".
    if (/^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line.trim())) {
      elements.push({ type: 'hr' });
      i++;
      continue;
    }

    // ── Setext heading: dòng `====` ngay dưới một đoạn ──
    // Không nhận thì cả dòng `=====` lọt vào Word. (Dòng `---` dưới đoạn văn vẫn
    // là gạch ngang như trước: AI hay dùng nó để ngăn phần, nhận thành tiêu đề
    // dễ sai hơn.)
    if (/^\s{0,3}=+\s*$/.test(line)) {
      const prev = elements[elements.length - 1];
      if (prev && prev.type === 'paragraph' && !prev.quote && i > 0 && lines[i - 1].trim() !== '') {
        const runs = prev.runs;
        elements[elements.length - 1] = { type: 'heading', level: 1, text: runs.map(r => r.text).join(''), runs };
        i++;
        continue;
      }
    }

    // ── Heading ────────────────────────────────────
    // Cho phép thụt 1-3 dấu cách và dấu `#` đóng tùy chọn (`## Tiêu đề ##`).
    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const runs = parseInline(headingMatch[2].trim());
      // `text` là chữ trần như ô bảng, không còn dấu Markdown.
      elements.push({ type: 'heading', level, text: runs.map(r => r.text).join(''), runs });
      i++;
      continue;
    }

    // ── Code block ─────────────────────────────────
    // Hàng rào ``` hoặc ~~~ (3 dấu trở lên), thụt tối đa 3 dấu cách. Dòng đóng
    // phải cùng ký tự và dài ít nhất bằng dòng mở: trước đây dòng đóng bị thụt
    // lề không khớp, cả phần còn lại của trang bị nuốt vào khối code.
    // Thụt sâu hơn (khối code nằm dưới bước "1.") chỉ nhận khi có dòng đóng, rồi bỏ phần thụt chung.
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    const fence = fenceMatch ? fenceMatch[2] : '';
    const deep = fenceMatch ? fenceMatch[1].length > 3 || fenceMatch[1].includes('\t') : false;
    const closeRe = fenceMatch ? new RegExp(`^\\s${deep ? '*' : '{0,3}'}${fence[0]}{${fence.length},}\\s*$`) : null;
    if (fenceMatch && !(fence[0] === '`' && fenceMatch[3].includes('`')) &&
        (!deep || lines.slice(i + 1).some(l => closeRe.test(l)))) {
      const codeLines = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(deep && lines[i].startsWith(fenceMatch[1]) ? lines[i].slice(fenceMatch[1].length) : lines[i]);
        i++;
      }
      i++; // Skip closing fence
      elements.push({ type: 'code', text: codeLines.join('\n') });
      continue;
    }

    // ── Table ──────────────────────────────────────
    // Nhận cả bảng GFM không có dấu `|` ở đầu dòng ("A | B" + "--- | ---").
    // Hàng bảng mở bằng `|` thì cũng đóng bằng `|`: `|x| + |y| = 5` là công thức giá trị tuyệt đối, không phải bảng.
    const pipeLed = line.trim().startsWith('|') && line.trim().endsWith('|') && line.trim().length > 1;
    if (line.includes('|') && (pipeLed || isTableSeparator(lines[i + 1]))) {
      const tableRows = [];
      let headerRow = null;
      let separatorSeen = false;
      let aligns = null;

      while (
        i < lines.length &&
        lines[i].includes('|') &&
        (pipeLed ? lines[i].trim().startsWith('|') : lines[i].trim() !== '')
      ) {
        // Chỉ bỏ ĐÚNG hàng phân cách ngay dưới tiêu đề. Trước đây mọi hàng chỉ
        // gồm `-` đều bị bỏ, kể cả hàng số liệu ghi "-" (không có giá trị) của
        // bảng tài chính.
        if (!separatorSeen && tableRows.length <= 1 && isTableSeparator(lines[i])) {
          separatorSeen = true;
          // `:-:` căn giữa, `--:` căn phải (cột số liệu); còn lại để mặc định.
          aligns = splitTableCells(lines[i].trim()).map(c => (/^:-+:$/.test(c.trim()) ? 'center' : /-:$/.test(c.trim()) ? 'right' : null));
          i++;
          continue;
        }

        const row = parseTableRow(lines[i]);
        if (!headerRow && tableRows.length === 0) {
          headerRow = row.map(c => ({ ...c, bold: true }));
          tableRows.push(headerRow);
        } else {
          tableRows.push(row);
        }
        i++;
      }

      if (tableRows.length > 0) {
        elements.push({ type: 'table', rows: tableRows, ...(aligns?.some(Boolean) ? { aligns } : {}) });
      }
      continue;
    }

    // ── Ordered list ───────────────────────────────
    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      const indent = listIndent(orderedMatch[1]);
      const text = orderedMatch[3];
      // numberText giữ nguyên nhãn gốc ("01", "0"): parseInt làm mất số 0 đứng đầu.
      elements.push({ type: 'listItem', ordered: true, number: parseInt(orderedMatch[2], 10), numberText: orderedMatch[2], indent, runs: parseInline(text) });
      i++;
      continue;
    }

    // ── Unordered list ─────────────────────────────
    const unorderedMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (unorderedMatch) {
      const indent = listIndent(unorderedMatch[1]);
      const text = unorderedMatch[2];
      elements.push({ type: 'listItem', ordered: false, indent, runs: parseInline(text) });
      i++;
      continue;
    }

    // ── Regular paragraph ──────────────────────────
    elements.push({ type: 'paragraph', runs: parseInline(line) });
    i++;
  }

  return elements;
}

/** Cấp lồng của mục danh sách: hai dấu cách hoặc một tab là một cấp. */
function listIndent(ws) {
  return Math.floor(ws.replace(/\t/g, '  ').length / 2);
}

/** Hàng phân cách tiêu đề bảng: mỗi ô dạng `---`, `:--`, `--:`, `:-:`. */
function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false;
  const t = line.trim();
  if (!t.includes('|')) return false;
  const cells = splitTableCells(t);
  return cells.length > 0 && cells.every(c => /^:?-+:?$/.test(c.trim()));
}

/**
 * Khối công thức bắt đầu ở dòng `start` (dòng mở bằng `$$` hoặc `\[`).
 * Trả { latex, next } hoặc null. Không thấy dấu đóng thì không coi là công thức.
 */
function readMathBlock(lines, start) {
  const first = lines[start].trim();
  const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : null;
  if (!open) return null;
  const close = open === '$$' ? '$$' : '\\]';
  const rest = first.slice(2);
  // Dấu đóng, có thể kèm số hiệu phương trình ngắn phía sau: `$$ (1)`, `\] (2.3)`.
  const closeAt = (t) => {
    if (t.endsWith(close)) return { body: t.slice(0, -close.length), label: '' };
    const idx = t.lastIndexOf(close);
    if (idx === -1) return null;
    const after = t.slice(idx + close.length).trim();
    return /^\(\s*[\w.\-]{1,10}\s*\)$/.test(after) ? { body: t.slice(0, idx), label: after } : null;
  };
  const withLabel = (latex, label) => (label ? `${latex} \\qquad ${label}` : latex);
  // Một dòng: $$ x^2 $$
  const one = rest.trim().length > close.length - 1 ? closeAt(rest.trim()) : null;
  if (one) {
    // `$$a$$ và $$b$$` trên cùng dòng: để phần inline xử lý.
    if (one.body.includes(close)) return null;
    return one.body.trim() ? { latex: withLabel(one.body.trim(), one.label), next: start + 1 } : null;
  }
  // Dòng mở đã đóng công thức rồi còn chữ phía sau (`$$a$$ là giá trị đầu.`):
  // là công thức trong dòng. Quét tiếp xuống dưới sẽ nuốt nhầm đoạn văn tới
  // dấu `$$` của công thức sau.
  if (rest.includes(close)) return null;
  const body = [rest];
  for (let j = start + 1; j < lines.length && j < start + 60; j++) {
    const t = lines[j].trim();
    const end = closeAt(t);
    if (end) {
      body.push(end.body);
      const latex = body.join('\n').trim();
      return latex ? { latex: withLabel(latex, end.label), next: j + 1 } : null;
    }
    if (t === '') return null; // dòng trống giữa chừng: không phải khối công thức
    body.push(lines[j]);
  }
  return null;
}

/**
 * Code span bắt đầu ở `i` (chuỗi n dấu `): trả vị trí NGAY SAU chuỗi đóng gồm
 * đúng n dấu `, hoặc -1. Nhờ vậy ``lệnh `x` và [a](b)`` không bị đóng ở dấu
 * ` thứ hai rồi phân tích nhầm phần bên trong.
 */
function codeSpanEnd(text, i) {
  let n = 0;
  while (text[i + n] === '`') n++;
  let j = i + n;
  while (j < text.length) {
    const k = text.indexOf('`', j);
    if (k === -1) return -1;
    let m = 0;
    while (text[k + m] === '`') m++;
    if (m === n) return k + m;
    j = k + m;
  }
  return -1;
}

// Ký tự giữ chỗ cho công thức trong dòng (vùng Private Use, không bao giờ có
// trong văn bản thật) để bộ tách in đậm/nghiêng không đụng vào `_`, `*` của LaTeX.
const MATH_OPEN = '\uE000';
const MATH_CLOSE = '\uE001';

/**
 * Tìm công thức trong dòng, thay bằng ký tự giữ chỗ.
 *
 * `$…$` theo quy tắc của Pandoc để không nhầm với tiền đô: sau `$` mở không
 * được là dấu cách, trước `$` đóng không được là dấu cách, và ngay sau `$` đóng
 * không được là chữ số. "giá $5 và $10" vì vậy vẫn là chữ thường.
 * Bỏ qua phần trong `code` và dấu `\$` đã thoát.
 */
function extractInlineMath(text) {
  const maths = [];
  if (!/[$\\]/.test(text)) return { text, maths };
  let out = '';
  let i = 0;
  const push = (latex) => {
    out += MATH_OPEN + maths.length + MATH_CLOSE;
    maths.push(latex);
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '`') {
      const end = codeSpanEnd(text, i);
      if (end !== -1) { out += text.slice(i, end); i = end; continue; }
      // Chuỗi ` không có cặp đóng: giữ nguyên cả chuỗi.
      let n = 0;
      while (text[i + n] === '`') n++;
      out += text.slice(i, i + n); i += n; continue;
    }
    if (c === '\\') {
      if (text[i + 1] === '(') {
        const end = text.indexOf('\\)', i + 2);
        if (end !== -1 && text.slice(i + 2, end).trim()) { push(text.slice(i + 2, end).trim()); i = end + 2; continue; }
      }
      if (text[i + 1] === '[') {
        const end = text.indexOf('\\]', i + 2);
        if (end !== -1 && text.slice(i + 2, end).trim()) { push(text.slice(i + 2, end).trim()); i = end + 2; continue; }
      }
      out += text.slice(i, i + 2); i += 2; continue;
    }
    if (c === '$') {
      if (text[i + 1] === '$') {
        const end = text.indexOf('$$', i + 2);
        if (end !== -1 && text.slice(i + 2, end).trim()) { push(text.slice(i + 2, end).trim()); i = end + 2; continue; }
        out += '$$'; i += 2; continue;
      }
      if (text[i + 1] && !/\s/.test(text[i + 1])) {
        let j = i + 1;
        let found = -1;
        while (j < text.length) {
          if (text[j] === '\\') { j += 2; continue; }
          if (text[j] === '$') {
            if (!/\s/.test(text[j - 1]) && !/[0-9]/.test(text[j + 1] || '')) found = j;
            break;
          }
          j++;
        }
        if (found !== -1) { push(text.slice(i + 1, found)); i = found + 1; continue; }
      }
    }
    out += c;
    i++;
  }
  return { text: out, maths };
}

/** Tách các ký tự giữ chỗ trong run ra thành run công thức riêng. */
function expandMathRuns(runs, maths) {
  const re = new RegExp(MATH_OPEN + '(\\d+)' + MATH_CLOSE, 'g');
  const out = [];
  for (const r of runs) {
    if (r.code || !r.text.includes(MATH_OPEN)) { out.push(r); continue; }
    let last = 0;
    for (const m of r.text.matchAll(re)) {
      if (m.index > last) out.push({ ...r, text: r.text.slice(last, m.index) });
      out.push({ ...r, text: maths[Number(m[1])], math: true });
      last = m.index + m[0].length;
    }
    if (last < r.text.length) out.push({ ...r, text: r.text.slice(last) });
  }
  return out;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Dấu `_` nằm GIỮA một từ thì không phải cú pháp in nghiêng.
 *
 * Trước đây `file_name_version` ra thành "file" + *name* + "version", và công
 * thức `$x_1 + y_2$` bị vặn thành chữ nghiêng. Tài liệu kỹ thuật đầy tên biến
 * snake_case và chỉ số dưới nên lỗi này xuất hiện liên tục.
 *
 * Quy tắc của CommonMark: `_` chỉ mở/đóng nhấn mạnh khi nó ở rìa từ. `*` thì
 * không bị ràng buộc này nên vẫn nhận bình thường.
 */
function isIntraWordUnderscore(str, i) {
  return WORD_CHAR.test(str[i - 1] || '') && WORD_CHAR.test(str[i + 1] || '');
}

/**
 * Vị trí dấu `*` / `_` đơn có thể mở (role 'open') hoặc đóng (role 'close')
 * nhấn mạnh.
 *
 * Theo quy tắc "flanking" của CommonMark: dấu mở phải dính vào chữ phía sau,
 * dấu đóng phải dính vào chữ phía trước. Thiếu quy tắc này thì
 * "2 * 3 = 6 và 4 * 5 = 20" thành chữ nghiêng và mất cả hai dấu nhân.
 * Chuỗi 2+ dấu liền nhau (`**`, `***`) là cú pháp khác, bỏ qua cả chuỗi.
 */
function findSingleChar(str, char, role = 'open', limit = Infinity) {
  let i = 0;
  while (i < str.length && i < limit) {
    if (str[i] === '\\') {
      // Ký tự bị thoát (\* \_) là ký tự thường, bỏ qua cả cặp.
      i += 2;
      continue;
    }
    if (str[i] === char) {
      let j = i;
      while (str[j] === char) j++;
      if (j - i >= 2) {
        i = j;
        continue;
      }
      if (char === '_' && isIntraWordUnderscore(str, i)) {
        i++;
        continue;
      }
      if (role === 'open' && (i + 1 >= str.length || /\s/.test(str[i + 1]))) {
        i++;
        continue;
      }
      if (role === 'close' && (i === 0 || /\s/.test(str[i - 1]))) {
        i++;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

/** indexOf chỉ xét vị trí bắt đầu < limit. */
function indexOfBefore(str, needle, from, limit) {
  for (let i = from; i < limit && i <= str.length - needle.length; i++) {
    if (str.startsWith(needle, i)) return i;
  }
  return -1;
}

/**
 * Vị trí của một chuỗi nhiều ký tự, bỏ qua bản bị thoát bằng dấu `\`.
 */
function findUnescaped(str, needle, role = null, limit = Infinity) {
  let from = 0;
  while (from <= str.length - needle.length) {
    // Có `limit` (cửa sổ ngắn của DelimScanner): đừng để indexOf quét hết đuôi
    // chuỗi chỉ để biết vị trí nằm ngoài cửa sổ.
    const idx = limit === Infinity ? str.indexOf(needle, from) : indexOfBefore(str, needle, from, limit);
    if (idx === -1 || idx >= limit) return -1;
    if (idx > 0 && str[idx - 1] === '\\') {
      from = idx + 1;
      continue;
    }
    if (needle === '__' || needle === '___') {
      // `__` giữa từ cũng là gạch dưới thường, không phải in đậm. Xét cả CỤM
      // dấu `_` liền nhau: `foo___bar` tìm `__` thì ký tự sau là `_` chứ không
      // phải chữ, nên trước đây lọt qua và biến đoạn giữa hai tên biến thành đậm.
      let runStart = idx;
      while (runStart > 0 && str[runStart - 1] === '_') runStart--;
      let runEnd = idx + needle.length;
      while (str[runEnd] === '_') runEnd++;
      if (WORD_CHAR.test(str[runStart - 1] || '') && WORD_CHAR.test(str[runEnd] || '')) {
        from = runEnd;
        continue;
      }
    }
    // Quy tắc flanking như dấu đơn: dấu mở phải dính chữ phía sau, dấu đóng dính
    // chữ phía trước. `** Chú thích: Xem **Bảng 1**` — `**` lẻ đầu dòng không
    // được bắt cặp với `**` mở của "Bảng 1".
    if (role === 'open' && (idx + needle.length >= str.length || /\s/.test(str[idx + needle.length]))) {
      from = idx + 1;
      continue;
    }
    if (role === 'close' && (idx === 0 || /\s/.test(str[idx - 1]))) {
      from = idx + 1;
      continue;
    }
    return idx;
  }
  return -1;
}

/**
 * Bỏ dấu `\` đứng trước ký tự cú pháp, trả về đúng ký tự người viết muốn thấy.
 * Chạy sau cùng, khi đã không còn cần nhận diện cú pháp nữa.
 */
function unescapeMarkdown(text) {
  // Mọi dấu câu ASCII đều thoát được (CommonMark); AI hay viết `\<`, `\&`, `x\^2`.
  return (text || '').replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');
}

function mergeConsecutiveRuns(runs) {
  if (runs.length <= 1) return runs;
  const merged = [];
  let current = runs[0];
  
  for (let i = 1; i < runs.length; i++) {
    const next = runs[i];
    if (!next.text) continue;
    if (!current.text) {
      current = next;
      continue;
    }
    
    if (
      current.bold === next.bold &&
      current.italic === next.italic &&
      current.code === next.code &&
      !!current.strike === !!next.strike
    ) {
      current.text += next.text;
    } else {
      merged.push(current);
      current = next;
    }
  }
  if (current.text) {
    merged.push(current);
  }
  return merged;
}

/** Ký tự ở `i` bị thoát: số dấu `\` liền ngay trước nó là số lẻ. */
function isEscapedAt(str, i) {
  let n = 0;
  while (i - 1 - n >= 0 && str[i - 1 - n] === '\\') n++;
  return n % 2 === 1;
}

/**
 * Bộ tìm dấu định dạng trên MỘT chuỗi, theo vị trí tuyệt đối, có nhớ kết quả.
 *
 * Trước đây mỗi vòng của parseInlineRecursive cắt phần đuôi rồi gọi lại
 * findSingleChar/findUnescaped từ đầu phần đuôi: dòng OCR có hàng nghìn cụm
 * **…** mà không có dấu `*` đơn nào thì mỗi vòng quét lại cả phần còn lại —
 * bậc hai (8.000 cụm mất vài giây). Giờ mỗi loại dấu nhớ "vị trí hợp lệ kế
 * tiếp"; vị trí hỏi chỉ tăng dần nên tổng chi phí quét gần tuyến tính.
 *
 * Kết quả GIỐNG HỆT cách cũ (cắt chuỗi tại `lo` rồi tìm): cách phân loại một
 * vị trí chỉ phụ thuộc chỗ cắt trong "cửa sổ" ngay tại `lo` (cụm cùng ký tự bắt
 * đầu ở `lo`, và vị trí `lo` với vai trò đóng). Phần cửa sổ đó vẫn quét bằng
 * hàm cũ trên chuỗi đã cắt; từ sau cửa sổ dùng phân loại theo toàn chuỗi, vốn
 * trùng với phân loại sau khi cắt (ký tự ngay trước `lo` luôn là ký tự cuối
 * của dấu đóng — `*`, `_`, `` ` ``, `~` — không phải chữ hay `\`).
 */
class DelimScanner {
  constructor(text) {
    this.text = text;
    this.cache = new Map();
  }

  /** Cuối cửa sổ phụ thuộc chỗ cắt `lo` cho dấu bắt đầu bằng ký tự `ch`. */
  _windowEnd(lo, ch) {
    // Nhớ cụm ký tự giống nhau vừa quét: dãy `*****…` dài không bị quét lại từ
    // đầu ở mỗi lượt (trước đây O(n²): 40.000 dấu `*` mất vài giây).
    const run = this._run;
    if (run && run.ch === ch && lo >= run.start && lo < run.end) return run.end;
    let e = lo;
    while (this.text[e] === ch) e++;
    if (e > lo) this._run = { ch, start: lo, end: e };
    return Math.max(e, lo + 1);
  }

  _cached(key, from, compute) {
    const c = this.cache.get(key);
    if (c && c.from <= from && (c.pos === -1 || c.pos >= from)) return c.pos;
    const pos = compute(from);
    this.cache.set(key, { from, pos });
    return pos;
  }

  /** Như findSingleChar(text.substring(lo), ch, role) nhưng trả vị trí tuyệt đối. */
  single(ch, role, lo) {
    const win = this._windowEnd(lo, ch);
    // Cửa sổ chỉ gồm một cụm ≥ 2 ký tự `ch`: findSingleChar chắc chắn bỏ qua cả cụm
    // (dấu đơn không nằm trong cụm), khỏi quét lại.
    const r = (win - lo >= 2 && this.text[lo] === ch) ? -1 : findSingleChar(this.text.substring(lo), ch, role, win - lo);
    if (r !== -1) return lo + r;
    return this._cached(`${ch}|${role}`, win, from => this._nextSingle(ch, role, from));
  }

  /** Như findUnescaped(text.substring(lo), needle, role) nhưng trả vị trí tuyệt đối. */
  multi(needle, role, lo) {
    const win = this._windowEnd(lo, needle[0]);
    const r = findUnescaped(this.text.substring(lo), needle, role, win - lo);
    if (r !== -1) return lo + r;
    return this._cached(`${needle}|${role}`, win, from => this._nextMulti(needle, role, from));
  }

  // Phân loại theo toàn chuỗi, cùng quy tắc với findSingleChar.
  _nextSingle(ch, role, from) {
    const str = this.text;
    let i = str.indexOf(ch, from);
    while (i !== -1) {
      if (isEscapedAt(str, i)) {
        i = str.indexOf(ch, i + 1);
        continue;
      }
      let s = i;
      while (s > 0 && str[s - 1] === ch && !isEscapedAt(str, s - 1)) s--;
      let e = i + 1;
      while (str[e] === ch) e++;
      if (e - s >= 2) {
        i = str.indexOf(ch, e);
        continue;
      }
      const bad = (ch === '_' && isIntraWordUnderscore(str, i))
        || (role === 'open' && (i + 1 >= str.length || /\s/.test(str[i + 1])))
        || (role === 'close' && (i === 0 || /\s/.test(str[i - 1])));
      if (!bad) return i;
      i = str.indexOf(ch, i + 1);
    }
    return -1;
  }

  // Phân loại theo toàn chuỗi, cùng quy tắc với findUnescaped.
  _nextMulti(needle, role, from) {
    return findUnescapedFrom(this.text, needle, role, from);
  }
}

/** findUnescaped bắt đầu từ `from` trên toàn chuỗi (nhìn lùi qua `from` được). */
function findUnescapedFrom(str, needle, role, from) {
  while (from <= str.length - needle.length) {
    const idx = str.indexOf(needle, from);
    if (idx === -1) return -1;
    if (idx > 0 && str[idx - 1] === '\\') {
      from = idx + 1;
      continue;
    }
    if (needle === '__' || needle === '___') {
      let runStart = idx;
      while (runStart > 0 && str[runStart - 1] === '_') runStart--;
      let runEnd = idx + needle.length;
      while (str[runEnd] === '_') runEnd++;
      if (WORD_CHAR.test(str[runStart - 1] || '') && WORD_CHAR.test(str[runEnd] || '')) {
        from = runEnd;
        continue;
      }
    }
    if (role === 'open' && (idx + needle.length >= str.length || /\s/.test(str[idx + needle.length]))) {
      from = idx + 1;
      continue;
    }
    if (role === 'close' && (idx === 0 || /\s/.test(str[idx - 1]))) {
      from = idx + 1;
      continue;
    }
    return idx;
  }
  return -1;
}

function findEndIdx(sc, target) {
  const text = sc.text;
  if (target.type === 'code') {
    // Trong `code` dấu `\` là chữ thường, không có thoát. Đóng bằng chuỗi `
    // dài đúng bằng chuỗi mở.
    const end = codeSpanEnd(text, target.start);
    return end === -1 ? -1 : end - target.len;
  }
  const from = target.start + target.len;
  if (target.delim === '*' || target.delim === '_') {
    return sc.single(target.delim, 'close', from);
  }
  // `**`, `__`, `***`, `___`, `~~`: bỏ qua dấu bị thoát và `__` giữa từ, giống
  // như khi tìm dấu mở.
  let end = sc.multi(target.delim, 'close', from);
  if (end === -1) return -1;
  // `**đậm *nghiêng***`: cụm đóng `***` gồm `*` của nghiêng rồi mới tới `**`, nên `**`
  // đóng ở hai dấu CUỐI của cụm (như CommonMark), không để sót `*` trong Word.
  if (target.delim === '**' || target.delim === '__') {
    const ch = target.delim[0];
    while (text[end + target.len] === ch) end++;
  }
  return end;
}

/**
 * Dấu định dạng sớm nhất từ vị trí `lo` của sc.text mà có dấu đóng tương ứng,
 * hoặc null. Vị trí trả về là tuyệt đối.
 */
function findFirstTarget(sc, lo) {
  const text = sc.text;
  const find = (delim) => sc.multi(delim, delim === '`' ? null : 'open', lo);

  const idxBoldItalicStars = find('***');
  const idxBoldItalicUnderscores = find('___');
  const idxCode = find('`');
  const idxBoldStars = find('**');
  const idxBoldUnderscores = find('__');
  const idxItalicStar = sc.single('*', 'open', lo);
  const idxItalicUnderscore = sc.single('_', 'open', lo);
  const idxStrike = find('~~');

  const targets = [];
  if (idxCode !== -1) {
    let n = 0;
    while (text[idxCode + n] === '`') n++;
    targets.push({ type: 'code', start: idxCode, len: n, delim: '`'.repeat(n) });
  }
  if (idxBoldItalicStars !== -1) targets.push({ type: 'bold+italic', start: idxBoldItalicStars, len: 3, delim: '***' });
  if (idxBoldItalicUnderscores !== -1) targets.push({ type: 'bold+italic', start: idxBoldItalicUnderscores, len: 3, delim: '___' });
  if (idxBoldStars !== -1) targets.push({ type: 'bold', start: idxBoldStars, len: 2, delim: '**' });
  if (idxBoldUnderscores !== -1) targets.push({ type: 'bold', start: idxBoldUnderscores, len: 2, delim: '__' });
  if (idxItalicStar !== -1) targets.push({ type: 'italic', start: idxItalicStar, len: 1, delim: '*' });
  if (idxItalicUnderscore !== -1) targets.push({ type: 'italic', start: idxItalicUnderscore, len: 1, delim: '_' });
  if (idxStrike !== -1) targets.push({ type: 'strike', start: idxStrike, len: 2, delim: '~~' });

  // Sort to process the earliest start index first, then the longest delimiter.
  targets.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.len - a.len));
  for (const target of targets) {
    const endIdx = findEndIdx(sc, target);
    if (endIdx !== -1) return { ...target, endIdx };
  }
  return null;
}

/**
 * Tách định dạng trong dòng. Phần chữ PHÍA SAU mỗi cụm định dạng được xử lý
 * bằng vòng lặp chứ không đệ quy: một dòng OCR dài có hàng chục nghìn cụm
 * **…** từng làm tràn stack ("Maximum call stack size exceeded"). Chỉ phần
 * BÊN TRONG cụm mới đệ quy, độ sâu bằng số lớp lồng nhau.
 */
function parseInlineRecursive(text, style) {
  if (!text) return [];

  if (style.code) {
    return [{ text, ...style }];
  }

  const runs = [];
  const sc = new DelimScanner(text);
  let lo = 0;
  while (lo < text.length) {
    const firstTarget = findFirstTarget(sc, lo);
    if (!firstTarget) {
      runs.push({ text: text.substring(lo), ...style });
      break;
    }

    const beforeText = text.substring(lo, firstTarget.start);
    let innerText = text.substring(firstTarget.start + firstTarget.len, firstTarget.endIdx);
    // ``` `` `x` `` ```: một dấu cách ở mỗi đầu code span chỉ để tách khỏi dấu `.
    if (firstTarget.type === 'code' && firstTarget.len > 1 && /^ .*\S.* $/s.test(innerText)) {
      innerText = innerText.slice(1, -1);
    }
    lo = firstTarget.endIdx + firstTarget.len;

    if (beforeText) {
      runs.push(...parseInlineRecursive(beforeText, style));
    }

    const newStyle = { ...style };
    if (firstTarget.type === 'code') {
      newStyle.code = true;
    } else if (firstTarget.type === 'bold') {
      newStyle.bold = true;
    } else if (firstTarget.type === 'italic') {
      newStyle.italic = true;
    } else if (firstTarget.type === 'bold+italic') {
      newStyle.bold = true;
      newStyle.italic = true;
    } else if (firstTarget.type === 'strike') {
      newStyle.strike = true;
    }

    runs.push(...parseInlineRecursive(innerText, newStyle));
  }

  return mergeConsecutiveRuns(runs);
}

// Ký tự giữ chỗ cho URL của liên kết: URL đầy `_`, `*` mà bộ tách nhấn mạnh
// không được đụng vào.
const LIT_OPEN = '\uE002';
const LIT_CLOSE = '\uE003';

/**
 * Liên kết `[chữ](url)` và ảnh trong dòng `![mô tả](src)`.
 *
 * Không xử lý thì cả cú pháp lọt nguyên vào Word. Liên kết giữ chữ, kèm URL
 * trong ngoặc để không mất thông tin; ảnh thành "[Hình ảnh: mô tả]" như ảnh
 * đứng riêng dòng. Bỏ qua phần trong `code` và dấu đã thoát.
 */
function extractLinks(text) {
  const lits = [];
  if (!text.includes('](')) return { text, lits };
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '`') {
      const end = codeSpanEnd(text, i);
      if (end !== -1) { out += text.slice(i, end); i = end; continue; }
    }
    if (c === '\\') { out += text.slice(i, i + 2); i += 2; continue; }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      const link = readLink(text, i);
      if (link) {
        let { label } = link;
        const { bang, url } = link;
        // Ảnh lồng trong liên kết `[![Mô tả](a.png)](https://…)`: xử lý phần nhãn
        // trước, đánh lại số các URL bên trong.
        if (label.includes('](')) {
          const inner = extractLinks(label);
          const re = new RegExp(LIT_OPEN + '(\\d+)' + LIT_CLOSE, 'g');
          label = inner.text.replace(re, (_, n) => `${LIT_OPEN}${lits.push(inner.lits[Number(n)]) - 1}${LIT_CLOSE}`);
        }
        if (bang) {
          out += `[${IMAGE_LABEL}: ${label.trim() || IMAGE_NONE}]`;
        } else {
          out += label;
          if (url && /^(https?:|mailto:|www\.)/i.test(url) && url !== label.trim()) {
            out += `${label ? ' ' : ''}(${LIT_OPEN}${lits.length}${LIT_CLOSE})`;
            lits.push(url);
          }
        }
        i = link.end;
        continue;
      }
    }
    out += c;
    i++;
  }
  return { text: out, lits };
}

/**
 * Đọc `[nhãn](url "tiêu đề")` hoặc `![mô tả](src)` bắt đầu ở `i`.
 * Nhãn được lồng ngoặc vuông (ảnh trong liên kết), URL được chứa ngoặc đơn cân
 * bằng (`…/wiki/Python_(programming_language)`): regex `[^)]*` cũ cắt cụt URL
 * và để thừa `)` ngoài văn bản. Trả { end, bang, label, url } hoặc null.
 */
function readLink(text, i) {
  let p = i;
  const bang = text[p] === '!';
  if (bang) p++;
  if (text[p] !== '[') return null;
  // Giới hạn độ dài quét để dòng có nhiều `[` không cặp không thành O(n²).
  const limit = Math.min(text.length, p + 2000);
  let depth = 0;
  let q = p;
  for (; q < limit; q++) {
    const ch = text[q];
    if (ch === '\\') { q++; continue; }
    if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) break;
  }
  if (q >= limit || text[q + 1] !== '(') return null;
  let r = q + 2;
  let d = 1;
  const rLimit = Math.min(text.length, r + 2000);
  for (; r < rLimit; r++) {
    const ch = text[r];
    if (ch === '\\') { r++; continue; }
    if (ch === '(') d++;
    else if (ch === ')' && --d === 0) break;
  }
  if (r >= rLimit) return null;
  const dest = text.slice(q + 2, r).trim();
  const m = dest.match(/^<?([^\s<>]*)>?(?:\s+"[^"]*")?$/);
  if (!m) return null;
  return { end: r + 1, bang, label: text.slice(p + 1, q), url: m[1] };
}

/**
 * Parse inline Markdown formatting: **bold**, *italic*, `code`, ***bold+italic***, ~~strike~~
 * @param {string} text
 * @returns {Run[]}
 */
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎' };
const toScript = (t, map, mark) => ([...t].every(c => map[c]) ? [...t].map(c => map[c]).join('') : `${mark}(${t})`);

/**
 * Thẻ HTML nội tuyến AI hay viết (`<br>`, `<sub>`, `<sup>`, `<b>`, `<i>`, `<u>`): đổi thành chữ / Markdown
 * tương ứng, không để lọt nguyên thẻ vào Word. Phần trong `code` giữ nguyên.
 */
function inlineHtmlToText(text) {
  if (!/<\/?(?:br|sub|sup|b|i|u|strong|em)\b/i.test(text)) return text;
  return text.split(/(`[^`]*`)/).map((part, k) => (k % 2 ? part : part
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<sup>([^<]*)<\/sup>/gi, (_, t) => toScript(t, SUP, '^'))
    .replace(/<sub>([^<]*)<\/sub>/gi, (_, t) => toScript(t, SUB, '_'))
    .replace(/<\/?(?:b|strong)>/gi, '**')
    .replace(/<\/?(?:i|em)>/gi, '*')
    .replace(/<\/?u>/gi, ''))).join('');
}

function parseInline(text) {
  if (!text) return [{ text: '', bold: false, italic: false, code: false }];
  const linked = extractLinks(inlineHtmlToText(text));
  const { text: mathMasked, maths } = extractInlineMath(linked.text);
  // Ô trống điền đáp án `______` (từ 3 dấu, không dính chữ): giữ nguyên, không coi là dấu nghiêng/đậm.
  // Làm sau khi tách công thức để không đụng vào `_` trong LaTeX.
  const masked = mathMasked.replace(/(^|[^\p{L}\p{N}_\\])(_{3,})(?=$|[^\p{L}\p{N}_])/gu,
    (_, pre, blank) => `${pre}${LIT_OPEN}${linked.lits.push(blank) - 1}${LIT_CLOSE}`);
  const runs = parseInlineRecursive(masked, { bold: false, italic: false, code: false });
  // Bỏ dấu `\` sau cùng: trước bước này còn cần nó để biết ký tự nào bị thoát.
  // `literal`: run có `\#` / `\`` đã thoát — bộ dọn cú pháp sót lại ở
  // docx-generator không được xoá dấu # / ` người viết cố ý giữ (`\# 42`).
  let plain = runs.map(r => (r.code ? r : {
    ...r,
    text: unescapeMarkdown(r.text),
    ...(/\\[#`]/.test(r.text) ? { literal: true } : {}),
  }));
  if (linked.lits.length) {
    const re = new RegExp(LIT_OPEN + '(\\d+)' + LIT_CLOSE, 'g');
    plain = plain.map(r => (r.text.includes(LIT_OPEN)
      ? { ...r, text: r.text.replace(re, (_, n) => linked.lits[Number(n)]) }
      : r));
  }
  return maths.length ? expandMathRuns(plain, maths) : plain;
}

/**
 * Parse a table row: | col1 | col2 | col3 |
 * @returns {Array<{text: string, bold: boolean}>}
 */
function parseTableRow(line) {
  return splitTableCells(line)
    .map(cell => {
      const text = cell.trim();
      const runs = parseInline(text);
      return {
        // text la chu tran, khong con dau cu phap: cho nao chi can doc chu thi
        // dung no, cho nao can in dam/nghieng thi dung runs.
        text: runs.map(r => r.text).join(''),
        bold: false,
        // Giữ cả bản đã tách định dạng để ô bảng in được chữ đậm/nghiêng thay
        // vì hiện thô `**B**`.
        runs,
      };
    });
}

/**
 * Các ô của một hàng bảng. Chỉ bỏ ô rỗng ở mép khi dòng THẬT SỰ mở/đóng bằng
 * `|`: trước đây luôn cắt slice(1, -1) nên hàng thiếu dấu `|` cuối
 * ("| Mã | Giá") mất luôn ô Giá.
 */
function splitTableCells(line) {
  const t = (line || '').trim();
  const cells = splitUnescapedPipes(t);
  if (t.startsWith('|')) cells.shift();
  // Dấu `|` cuối bị thoát khi có SỐ LẺ dấu `\` đứng trước (`\\|` là dấu `\`
  // đã thoát rồi mới tới `|` đóng ô).
  const trailingSlashes = (t.match(/(\\*)\|$/) || [, null])[1];
  if (cells.length > 0 && trailingSlashes !== null && trailingSlashes.length % 2 === 0 && t.length > 0) cells.pop();
  return cells;
}

/**
 * Tách một hàng bảng theo dấu `|`, bỏ qua `\|` là ký tự thường.
 *
 * Tách thẳng bằng split('|') làm một ô chứa `x\|y` nứt thành hai ô, hàng đó dôi
 * ra một cột và cả bảng lệch từ đó trở xuống.
 */
function splitUnescapedPipes(line) {
  const cells = [];
  let buf = '';
  // Vùng không được tách: code span và công thức trong dòng. `$P(A|B)$`,
  // `$|x|$` hay `` `a | b` `` trong ô bảng từng bị cắt đôi, bảng lệch cột và
  // dấu `$` lọt ra file Word.
  const protectedEnd = (i) => {
    if (line[i] === '`') return codeSpanEnd(line, i);
    if (line[i] === '\\' && line[i + 1] === '(') {
      const e = line.indexOf('\\)', i + 2);
      return e === -1 ? -1 : e + 2;
    }
    if (line[i] === '$') {
      if (line[i + 1] === '$') {
        const e = line.indexOf('$$', i + 2);
        return e === -1 ? -1 : e + 2;
      }
      // Quy tắc như extractInlineMath (không nhầm tiền đô "$5 | $10").
      if (!line[i + 1] || /\s/.test(line[i + 1])) return -1;
      for (let j = i + 1; j < line.length; j++) {
        if (line[j] === '\\') { j++; continue; }
        if (line[j] === '$') {
          // `| $5 | 10$ |`: dấu `|` có cách hai bên là ranh giới ô, không phải công thức.
          const ok = !/\s/.test(line[j - 1]) && !/[0-9]/.test(line[j + 1] || '') && !/\s\|\s/.test(line.slice(i, j));
          return ok ? j + 1 : -1;
        }
      }
    }
    return -1;
  };
  for (let i = 0; i < line.length; i++) {
    const end = protectedEnd(i);
    if (end !== -1) {
      buf += line.slice(i, end);
      i = end - 1;
      continue;
    }
    if (line[i] === '\\' && i + 1 < line.length) {
      // `\|` là ký tự thường; `\\` là dấu `\` đã thoát (dấu `|` sau nó vẫn tách ô).
      buf += line[i] + line[i + 1];
      i++;
      continue;
    }
    if (line[i] === '|') {
      cells.push(buf);
      buf = '';
      continue;
    }
    buf += line[i];
  }
  cells.push(buf);
  return cells;
}

module.exports = { parseMarkdown, parseInline, withImageLabels };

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
 *   { type: 'heading', level: 1-6, text: string, runs: Run[] }
 *   { type: 'paragraph', runs: Run[] }
 *   { type: 'table', rows: Row[][] }   // Row = array of { text, bold, colspan }
 *   { type: 'list', ordered: boolean, items: ListItem[] }
 *   { type: 'listItem', runs: Run[], indent: number }
 *   { type: 'blank' }
 *   { type: 'hr' }
 *   { type: 'image', alt: string }
 *   { type: 'code', text: string }
 *   { type: 'math', latex: string }          // công thức đứng riêng: $$…$$ hoặc \[…\]
 *
 * Run = { text: string, bold: boolean, italic: boolean, code: boolean, strike?: boolean, math?: boolean }
 *   math: true nghĩa là text là chuỗi LaTeX của một công thức trong dòng ($…$ hoặc \(…\)).
 */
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
    const imageMatch = line.trim().match(/^!\[([^\]]*)\]\([^)]*\)$/);
    if (imageMatch) {
      elements.push({ type: 'image', alt: imageMatch[1] || 'không có mô tả' });
      i++;
      continue;
    }

    // ── Trích dẫn `> …` ───────────────────────────
    // Không có nhánh này thì dấu `>` lọt nguyên vào Word. Chính BaseProvider
    // cũng chèn cảnh báo "> ⚠️ **Trang này…**" khi trang bị cắt.
    // `>5 mg/L`, `> 5 mg/L`, `>=90%`: dấu so sánh của số liệu, không phải trích dẫn — giữ nguyên dấu `>`.
    const quoteMatch = line.match(/^\s{0,3}>(?!\s*[=\d.,+-])\s?(.*)$/);
    if (quoteMatch) {
      const inner = quoteMatch[1].replace(/^(?:>\s?)+/, '');
      if (inner.trim()) elements.push({ type: 'paragraph', quote: true, runs: parseInline(inner.trim()) });
      i++;
      continue;
    }

    // ── Horizontal rule ───────────────────────────
    if (/^[-*_]{3,}\s*$/.test(line.trim())) {
      elements.push({ type: 'hr' });
      i++;
      continue;
    }

    // ── Heading ────────────────────────────────────
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      elements.push({ type: 'heading', level, text, runs: parseInline(text) });
      i++;
      continue;
    }

    // ── Code block ─────────────────────────────────
    if (line.startsWith('```')) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // Skip closing ```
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
        elements.push({ type: 'table', rows: tableRows });
      }
      continue;
    }

    // ── Ordered list ───────────────────────────────
    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      const indent = Math.floor(orderedMatch[1].length / 2);
      const text = orderedMatch[3];
      // numberText giữ nguyên nhãn gốc ("01", "0"): parseInt làm mất số 0 đứng đầu.
      elements.push({ type: 'listItem', ordered: true, number: parseInt(orderedMatch[2], 10), numberText: orderedMatch[2], indent, runs: parseInline(text) });
      i++;
      continue;
    }

    // ── Unordered list ─────────────────────────────
    const unorderedMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (unorderedMatch) {
      const indent = Math.floor(unorderedMatch[1].length / 2);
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
  // Một dòng: $$ x^2 $$
  if (rest.trim().endsWith(close) && rest.trim().length > close.length - 1) {
    const body = rest.trim().slice(0, -close.length);
    // `$$a$$ và $$b$$` trên cùng dòng: để phần inline xử lý.
    if (body.includes(close)) return null;
    return body.trim() ? { latex: body.trim(), next: start + 1 } : null;
  }
  const body = [rest];
  for (let j = start + 1; j < lines.length && j < start + 60; j++) {
    const t = lines[j].trim();
    if (t.endsWith(close)) {
      body.push(t.slice(0, -close.length));
      const latex = body.join('\n').trim();
      return latex ? { latex, next: j + 1 } : null;
    }
    if (t === '') return null; // dòng trống giữa chừng: không phải khối công thức
    body.push(lines[j]);
  }
  return null;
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
      const end = text.indexOf('`', i + 1);
      if (end !== -1) { out += text.slice(i, end + 1); i = end + 1; continue; }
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
function findSingleChar(str, char, role = 'open') {
  let i = 0;
  while (i < str.length) {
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

/**
 * Vị trí của một chuỗi nhiều ký tự, bỏ qua bản bị thoát bằng dấu `\`.
 */
function findUnescaped(str, needle) {
  let from = 0;
  while (from <= str.length - needle.length) {
    const idx = str.indexOf(needle, from);
    if (idx === -1) return -1;
    if (idx > 0 && str[idx - 1] === '\\') {
      from = idx + 1;
      continue;
    }
    if (needle === '__' || needle === '___') {
      // `__` giữa từ cũng là gạch dưới thường, không phải in đậm.
      const before = str[idx - 1] || '';
      const after = str[idx + needle.length] || '';
      if (WORD_CHAR.test(before) && WORD_CHAR.test(after)) {
        from = idx + 1;
        continue;
      }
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
  return (text || '').replace(/\\([\\`*_{}\[\]()#+\-.!|~%$])/g, '$1');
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

function findEndIdx(text, target) {
  if (target.type === 'code') {
    // Trong `code` dấu `\` là chữ thường, không có thoát.
    return text.indexOf('`', target.start + 1);
  }
  const from = target.start + target.len;
  if (target.delim === '*' || target.delim === '_') {
    const candidate = findSingleChar(text.substring(from), target.delim, 'close');
    return candidate === -1 ? -1 : from + candidate;
  }
  // `**`, `__`, `***`, `___`, `~~`: bỏ qua dấu bị thoát và `__` giữa từ, giống
  // như khi tìm dấu mở.
  const rel = findUnescaped(text.substring(from), target.delim);
  if (rel === -1) return -1;
  let end = from + rel;
  // `**đậm *nghiêng***`: cụm đóng `***` gồm `*` của nghiêng rồi mới tới `**`, nên `**`
  // đóng ở hai dấu CUỐI của cụm (như CommonMark), không để sót `*` trong Word.
  if (target.delim === '**' || target.delim === '__') {
    const ch = target.delim[0];
    while (text[end + target.len] === ch) end++;
  }
  return end;
}

/**
 * Dấu định dạng sớm nhất trong `text` mà có dấu đóng tương ứng, hoặc null.
 * `absent`: các dấu đã biết là không còn trong phần chữ phía sau (chỉ dùng cho
 * dấu không phụ thuộc ký tự đứng trước), khỏi quét lại cả dòng mỗi vòng.
 */
function findFirstTarget(text, absent) {
  const find = (delim) => {
    if (absent.has(delim)) return -1;
    const idx = findUnescaped(text, delim);
    if (idx === -1 && STABLE_DELIMS.has(delim)) absent.add(delim);
    return idx;
  };

  const idxBoldItalicStars = find('***');
  const idxBoldItalicUnderscores = find('___');
  const idxCode = find('`');
  const idxBoldStars = find('**');
  const idxBoldUnderscores = find('__');
  const idxItalicStar = findSingleChar(text, '*');
  const idxItalicUnderscore = findSingleChar(text, '_');
  const idxStrike = find('~~');

  const targets = [];
  if (idxCode !== -1) targets.push({ type: 'code', start: idxCode, len: 1, delim: '`' });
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
    const endIdx = findEndIdx(text, target);
    if (endIdx !== -1) return { ...target, endIdx };
  }
  return null;
}

// Dấu mà kết quả tìm không đổi khi cắt bớt phần đầu chuỗi (không xét `_` giữa từ).
const STABLE_DELIMS = new Set(['***', '**', '`', '~~']);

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
  const absent = new Set();
  let rest = text;
  while (rest) {
    const firstTarget = findFirstTarget(rest, absent);
    if (!firstTarget) {
      runs.push({ text: rest, ...style });
      break;
    }

    const beforeText = rest.substring(0, firstTarget.start);
    const innerText = rest.substring(firstTarget.start + firstTarget.len, firstTarget.endIdx);
    rest = rest.substring(firstTarget.endIdx + firstTarget.len);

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
      const end = text.indexOf('`', i + 1);
      if (end !== -1) { out += text.slice(i, end + 1); i = end + 1; continue; }
    }
    if (c === '\\') { out += text.slice(i, i + 2); i += 2; continue; }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      const m = text.slice(i).match(/^(!?)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/);
      if (m) {
        const [all, bang, label, url] = m;
        if (bang) {
          out += `[Hình ảnh: ${label.trim() || 'không có mô tả'}]`;
        } else {
          out += label;
          if (url && /^(https?:|mailto:|www\.)/i.test(url) && url !== label.trim()) {
            out += `${label ? ' ' : ''}(${LIT_OPEN}${lits.length}${LIT_CLOSE})`;
            lits.push(url);
          }
        }
        i += all.length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return { text: out, lits };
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
  let plain = runs.map(r => (r.code ? r : { ...r, text: unescapeMarkdown(r.text) }));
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
  if (cells.length > 0 && /(^|[^\\])\|$/.test(t)) cells.pop();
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
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      buf += '\\|';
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

module.exports = { parseMarkdown, parseInline };

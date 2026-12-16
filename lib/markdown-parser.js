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
 * Run = { text: string, bold: boolean, italic: boolean, code: boolean, math?: boolean }
 *   math: true nghĩa là text là chuỗi LaTeX của một công thức trong dòng ($…$ hoặc \(…\)).
 */
function parseMarkdown(markdown) {
  if (!markdown || markdown.trim() === '') return [];

  const lines = markdown.split('\n');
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
    if (line.includes('|') && line.trim().startsWith('|')) {
      const tableRows = [];
      let headerRow = null;

      while (i < lines.length && lines[i].includes('|') && lines[i].trim().startsWith('|')) {
        const row = parseTableRow(lines[i]);

        // Skip separator row (---|---  pattern)
        if (row.every(cell => /^[-: ]+$/.test(cell.text))) {
          i++;
          continue;
        }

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
      elements.push({ type: 'listItem', ordered: true, number: parseInt(orderedMatch[2]), indent, runs: parseInline(text) });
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

function findSingleChar(str, char) {
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\\') {
      // Ký tự bị thoát (\* \_) là ký tự thường, bỏ qua cả cặp.
      i += 2;
      continue;
    }
    if (str[i] === char) {
      if (str[i + 1] === char) {
        i += 2;
        continue;
      }
      if (char === '_' && isIntraWordUnderscore(str, i)) {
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
      current.code === next.code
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
    return text.indexOf('`', target.start + 1);
  } else if (target.delim === '***') {
    return text.indexOf('***', target.start + 3);
  } else if (target.delim === '___') {
    return text.indexOf('___', target.start + 3);
  } else if (target.delim === '**') {
    return text.indexOf('**', target.start + 2);
  } else if (target.delim === '__') {
    return text.indexOf('__', target.start + 2);
  } else if (target.delim === '*') {
    const searchStart = target.start + 1;
    const candidate = findSingleChar(text.substring(searchStart), '*');
    if (candidate !== -1) {
      return searchStart + candidate;
    }
  } else if (target.delim === '_') {
    const searchStart = target.start + 1;
    const candidate = findSingleChar(text.substring(searchStart), '_');
    if (candidate !== -1) {
      return searchStart + candidate;
    }
  }
  return -1;
}

function parseInlineRecursive(text, style) {
  if (!text) return [];

  if (style.code) {
    return [{ text, ...style }];
  }

  const idxBoldItalicStars = findUnescaped(text, '***');
  const idxBoldItalicUnderscores = findUnescaped(text, '___');
  const idxCode = findUnescaped(text, '`');
  const idxBoldStars = findUnescaped(text, '**');
  const idxBoldUnderscores = findUnescaped(text, '__');
  const idxItalicStar = findSingleChar(text, '*');
  const idxItalicUnderscore = findSingleChar(text, '_');

  const targets = [];
  if (idxCode !== -1) targets.push({ type: 'code', start: idxCode, len: 1, delim: '`' });
  if (idxBoldItalicStars !== -1) targets.push({ type: 'bold+italic', start: idxBoldItalicStars, len: 3, delim: '***' });
  if (idxBoldItalicUnderscores !== -1) targets.push({ type: 'bold+italic', start: idxBoldItalicUnderscores, len: 3, delim: '___' });
  if (idxBoldStars !== -1) targets.push({ type: 'bold', start: idxBoldStars, len: 2, delim: '**' });
  if (idxBoldUnderscores !== -1) targets.push({ type: 'bold', start: idxBoldUnderscores, len: 2, delim: '__' });
  if (idxItalicStar !== -1) targets.push({ type: 'italic', start: idxItalicStar, len: 1, delim: '*' });
  if (idxItalicUnderscore !== -1) targets.push({ type: 'italic', start: idxItalicUnderscore, len: 1, delim: '_' });

  // For each target, check if it has a matching endIdx
  const validTargets = [];
  for (const target of targets) {
    const endIdx = findEndIdx(text, target);
    if (endIdx !== -1) {
      validTargets.push({ ...target, endIdx });
    }
  }

  if (validTargets.length === 0) {
    return [{ text, ...style }];
  }

  // Sort valid targets to process the earliest start index first, and then the longest delimiter length
  validTargets.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return b.len - a.len;
  });

  const firstTarget = validTargets[0];
  const beforeText = text.substring(0, firstTarget.start);
  const innerText = text.substring(firstTarget.start + firstTarget.len, firstTarget.endIdx);
  const afterText = text.substring(firstTarget.endIdx + firstTarget.len);

  const runs = [];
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
  }

  runs.push(...parseInlineRecursive(innerText, newStyle));

  if (afterText) {
    runs.push(...parseInlineRecursive(afterText, style));
  }

  return mergeConsecutiveRuns(runs);
}

/**
 * Parse inline Markdown formatting: **bold**, *italic*, `code`, ***bold+italic***
 * @param {string} text
 * @returns {Run[]}
 */
function parseInline(text) {
  if (!text) return [{ text: '', bold: false, italic: false, code: false }];
  const { text: masked, maths } = extractInlineMath(text);
  const runs = parseInlineRecursive(masked, { bold: false, italic: false, code: false });
  // Bỏ dấu `\` sau cùng: trước bước này còn cần nó để biết ký tự nào bị thoát.
  const plain = runs.map(r => (r.code ? r : { ...r, text: unescapeMarkdown(r.text) }));
  return maths.length ? expandMathRuns(plain, maths) : plain;
}

/**
 * Parse a table row: | col1 | col2 | col3 |
 * @returns {Array<{text: string, bold: boolean}>}
 */
function parseTableRow(line) {
  return splitUnescapedPipes(line)
    .slice(1, -1) // Remove empty first/last items from leading/trailing |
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

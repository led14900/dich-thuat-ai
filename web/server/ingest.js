/**
 * ingest.js — nhận file/văn bản người dùng gửi lên, cắt thành các "đơn vị"
 * (trang PDF, ảnh, đoạn văn bản) và tạo job ở trạng thái queued.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { getDb, tx, jobDir, getSetting, DATA_DIR } = require('./db');
const { getModel, estimateMicro, reservedMicro } = require('./billing');
const { parseGlossary } = require('./glossary');

const execFileP = promisify(execFile);

const LANGUAGES = [
  ['Vietnamese', 'Tiếng Việt'], ['English', 'Tiếng Anh'], ['Chinese (Simplified)', 'Tiếng Trung giản thể'],
  ['Chinese (Traditional)', 'Tiếng Trung phồn thể'], ['Japanese', 'Tiếng Nhật'], ['Korean', 'Tiếng Hàn'],
  ['French', 'Tiếng Pháp'], ['German', 'Tiếng Đức'], ['Spanish', 'Tiếng Tây Ban Nha'], ['Russian', 'Tiếng Nga'],
  ['Thai', 'Tiếng Thái'], ['Indonesian', 'Tiếng Indonesia'], ['Lao', 'Tiếng Lào'], ['Khmer', 'Tiếng Khmer'],
  ['Portuguese', 'Tiếng Bồ Đào Nha'], ['Italian', 'Tiếng Ý'], ['Arabic', 'Tiếng Ả Rập'], ['Hindi', 'Tiếng Hindi'],
];
const LANG_SET = new Set(LANGUAGES.map(l => l[0]));
const MODES = ['bilingual', 'two-column', 'clean'];

const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
// Proxy AI nhận ảnh trong JSON dạng base64; 4 MB thô ≈ 5,3 MB trên dây.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
// Một đơn vị văn bản ~ 1–2 trang A4. Đủ ngữ cảnh, không quá dài cho một lượt trả lời.
const CHUNK_CHARS = 4000;

const MAX_ACTIVE_JOBS = 10;

class UserError extends Error { constructor(m) { super(m); this.name = 'UserError'; } }

/**
 * Tách đoạn theo dòng trống, nhưng khối code rào ``` / ~~~ có dòng trống bên trong vẫn là MỘT đoạn:
 * cắt giữa khối code thì mỗi lượt AI nhận một nửa khối, bản dịch hở thẻ mở/đóng.
 */
function splitParagraphs(md) {
  const parts = md.replace(/\r\n/g, '\n').split(/(\n{2,})/);
  const paras = [];
  let buf = null;
  let inFence = false;
  for (let i = 0; i < parts.length; i += 2) {
    buf = buf === null ? parts[i] : buf + parts[i - 1] + parts[i];
    const fences = (parts[i].match(/^[ \t]*(?:```|~~~)/gm) || []).length;
    if (fences % 2) inFence = !inFence;
    if (!inFence) { paras.push(buf); buf = null; }
  }
  if (buf !== null) paras.push(buf);
  return paras.map(p => p.trim()).filter(Boolean);
}

const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})[^\n]*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Gom các dòng thành mẩu, mỗi mẩu (kể cả `extra` ký tự đầu/cuối) không quá max. Dòng quá dài cắt cứng. */
function groupLines(lines, budget) {
  const out = [];
  let cur = [];
  let len = 0;
  for (let line of lines) {
    while (line.length > budget) {
      if (cur.length) { out.push(cur); cur = []; len = 0; }
      let end = budget;
      const c = line.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end--;
      out.push([line.slice(0, end)]);
      line = line.slice(end);
    }
    if (cur.length && len + 1 + line.length > budget) { out.push(cur); cur = []; len = 0; }
    len += (cur.length ? 1 : 0) + line.length;
    cur.push(line);
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Đoạn quá dài là khối code rào hoặc bảng: cắt theo dòng để mỗi phần vẫn là Markdown hợp lệ.
 * Khối code: mỗi mẩu tự đóng rào, mẩu sau mở lại bằng đúng dòng mở. Bảng: cắt theo hàng, chép
 * hai dòng tiêu đề vào đầu mỗi mẩu (đầu ra thành nhiều bảng liền nhau, mỗi bảng đủ tiêu đề).
 * Không phải hai loại này thì trả null (cắt theo câu như cũ).
 */
function splitStructured(p, max) {
  const lines = p.split('\n');
  const fence = FENCE_OPEN_RE.exec(lines[0]);
  if (fence) {
    const [, indent, marker] = fence;
    const closeRe = new RegExp('^[ \\t]*' + (marker[0] === '`' ? '`' : '~') + '{' + marker.length + ',}\\s*$');
    let close = lines.findIndex((l, i) => i > 0 && closeRe.test(l));
    if (close < 0) close = lines.length;
    const body = lines.slice(1, close);
    const tail = lines.slice(close + 1).join('\n').trim();
    const closeLine = indent + marker;
    const budget = max - lines[0].length - closeLine.length - 2;
    if (budget < 200) return null;
    const pieces = groupLines(body, budget).map(g => [lines[0], ...g, closeLine].join('\n'));
    if (!pieces.length) pieces.push(lines[0] + '\n' + closeLine);
    return tail ? [...pieces, tail] : pieces;
  }
  if (lines.length > 2 && /^\s*\|/.test(lines[0]) && TABLE_SEP_RE.test(lines[1]) && lines[1].includes('-')) {
    const head = lines.slice(0, 2).join('\n');
    const budget = max - head.length - 1;
    if (budget < 200) return null;
    // Hàng dài hơn cả phần còn lại: để cách cắt theo câu xử lý (hiếm).
    if (lines.slice(2).some(l => l.length > budget)) return null;
    return groupLines(lines.slice(2), budget).map(g => head + '\n' + g.join('\n'));
  }
  return null;
}

/** Cắt Markdown theo đoạn (dòng trống), không cắt giữa đoạn trừ khi một đoạn quá dài. */
function chunkMarkdown(md, max = CHUNK_CHARS) {
  const paras = splitParagraphs(md).flatMap(p => (p.length > max && splitStructured(p, max)) || [p]);
  const chunks = [];
  let cur = '';
  const push = () => { if (cur.trim()) chunks.push(cur.trim()); cur = ''; };
  for (let p of paras) {
    while (p.length > max) {
      // Đoạn quá dài: cắt sau dấu câu (kể cả 。！？ của tiếng Trung/Nhật) hoặc xuống dòng gần nhất
      // trước giới hạn; không có thì sau dấu cách; vẫn không có thì cắt cứng đúng max ký tự.
      // end là vị trí kết thúc (không gồm), luôn ≤ max.
      const at = (needle) => { const i = p.lastIndexOf(needle, max - needle.length); return i < 0 ? -1 : i + needle.length; };
      let end = Math.max(at('. '), at('! '), at('? '), at('\n'), at('。'), at('！'), at('？'));
      if (end < max * 0.5) end = at(' ');
      if (end < max * 0.5) {
        end = max;
        // Không cắt đôi ký tự ngoài BMP (emoji, chữ Hán hiếm) là cặp surrogate UTF-16.
        const c = p.charCodeAt(end - 1);
        if (c >= 0xd800 && c <= 0xdbff) end--;
      }
      push();
      chunks.push(p.slice(0, end).trim());
      p = p.slice(end).trim();
    }
    if (cur && cur.length + p.length + 2 > max) push();
    cur += (cur ? '\n\n' : '') + p;
  }
  push();
  return chunks;
}

async function pdfPageCount(file) {
  try {
    const { stdout } = await execFileP('pdfinfo', [file], { timeout: 30_000 });
    const m = stdout.match(/^Pages:\s+(\d+)/m);
    if (!m) throw new Error('no pages');
    return Number(m[1]);
  } catch (err) {
    // Máy chủ thiếu pdfinfo / không có quyền chạy / quá tải hết giờ: lỗi máy chủ (ghi log, trả 500),
    // không đổ cho file của khách.
    if (err.code === 'ENOENT' || err.code === 'EACCES' || err.killed) throw err;
    if (/password|Incorrect/i.test(String(err.stderr || err.message))) {
      throw new UserError('PDF có mật khẩu. Hãy gỡ mật khẩu rồi tải lại.');
    }
    throw new UserError('Không đọc được file PDF (file hỏng hoặc không phải PDF).');
  }
}

// Tổng dung lượng sau giải nén tối đa của file Word: tài liệu thật (kể cả nhiều ảnh) hiếm khi tới mức này.
const MAX_DOCX_UNZIPPED = 300 * 1024 * 1024;

/**
 * File Word là file zip: một file nhỏ cố ý có thể bung ra hàng chục GB và làm hết bộ nhớ. Đếm dung lượng thật
 * bằng cách giải nén theo luồng rồi bỏ đi (không tin con số ghi trong file), dừng ngay khi vượt ngưỡng.
 * @returns {Promise<number>} tổng byte sau giải nén; ném UserError khi vượt ngưỡng hoặc không phải file zip
 */
async function assertDocxSize(file, limit = MAX_DOCX_UNZIPPED) {
  const zlib = require('zlib');
  const bad = () => new UserError('Không đọc được file Word (file hỏng, có mật khẩu hoặc không phải .docx). Hãy lưu lại thành .docx rồi thử lại.');
  const tooBig = () => new UserError(`File Word quá lớn sau khi giải nén (tối đa ${Math.round(limit / 1024 / 1024)} MB). Hãy chia nhỏ file hoặc giảm bớt ảnh.`);
  const buf = await fs.promises.readFile(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > buf.length) throw bad();
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let declared = 0;
  for (let k = 0; k < count; k++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw bad();
    const e = { method: buf.readUInt16LE(at + 10), packed: buf.readUInt32LE(at + 20), local: buf.readUInt32LE(at + 42) };
    declared += buf.readUInt32LE(at + 24);
    if (declared > limit) throw tooBig();
    entries.push(e);
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  let total = 0;
  for (const e of entries) {
    if (e.local + 30 > buf.length) throw bad();
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    if (start + e.packed > buf.length) throw bad();
    if (e.method !== 8) { total += e.packed; if (total > limit) throw tooBig(); continue; }
    await new Promise((resolve, reject) => {
      const z = zlib.createInflateRaw();
      z.on('data', (c) => { total += c.length; if (total > limit) z.destroy(tooBig()); });
      z.on('end', resolve);
      z.on('error', (err) => reject(err instanceof UserError ? err : bad()));
      z.end(buf.subarray(start, start + e.packed));
    });
  }
  return total;
}

async function docxToMarkdown(file) {
  await assertDocxSize(file);
  const mammoth = require('mammoth');
  // Không đọc ảnh nhúng (mặc định mammoth mã hoá base64 cả ảnh vào RAM rồi mới bị bỏ đi).
  const convertImage = mammoth.images.imgElement(() => ({ src: 'HINHANH' }));
  let html;
  try {
    // Qua HTML (không dùng convertToMarkdown): Markdown của mammoth bỏ mất bảng, bảng Word thành các đoạn rời.
    ({ value: html } = await mammoth.convertToHtml({ path: file }, { convertImage }));
  } catch (e) {
    // File hỏng, có mật khẩu hoặc là .doc đổi tên: lỗi của file, không phải lỗi máy chủ.
    console.warn('[ingest] không đọc được DOCX:', e.message);
    throw new UserError('Không đọc được file Word (file hỏng, có mật khẩu hoặc không phải .docx). Hãy lưu lại thành .docx rồi thử lại.');
  }
  // Ký tự NUL (file Word lạ/hỏng): SQLite cắt chuỗi tại NUL, phần sau sẽ mất khi lưu.
  return htmlToMarkdown(html).replace(/!\[[^\]]*\]\(HINHANH\)/g, '[Hình ảnh]').replace(/\u0000/g, '');
}

/** Đọc file .txt/.md: UTF-8 (có hoặc không BOM) hoặc UTF-16 có BOM; bảng mã khác thì báo lỗi thay vì dịch chữ lỗi mã. */
function decodeText(buf) {
  let enc = 'utf-8';
  if (buf[0] === 0xff && buf[1] === 0xfe) enc = 'utf-16le';
  else if (buf[0] === 0xfe && buf[1] === 0xff) enc = 'utf-16be';
  try {
    return new TextDecoder(enc, { fatal: true }).decode(buf);
  } catch {
    throw new UserError('File văn bản không ở mã UTF-8 (có thể là bảng mã cũ như TCVN3/VNI hoặc Windows-1252). Hãy lưu lại dạng UTF-8 rồi tải lên.');
  }
}

/** Ảnh thật đúng loại theo byte đầu file, không chỉ theo đuôi (file đổi đuôi sẽ hỏng ở worker sau khi đã xếp hàng). */
function imageMatches(buf, ext) {
  if (!buf || buf.length < 12) return false;
  if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === '.png') return buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG';
  if (ext === '.webp') return buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP';
  return false;
}

/**
 * Chặn sớm văn bản chắc chắn vượt giới hạn số phần, trước khi cắt đoạn (tốn CPU/RAM với file lớn).
 * Mỗi phần chứa tối đa CHUNK_CHARS ký tự không kể khoảng trắng, nên vượt mức này thì chắc chắn quá số phần.
 */
function assertTextSize(text, maxUnits) {
  if (text.length <= maxUnits * CHUNK_CHARS) return;
  if (text.replace(/\s+/g, '').length > maxUnits * CHUNK_CHARS) {
    throw new UserError(`Tài liệu quá dài (tối đa ${maxUnits} phần mỗi lần). Hãy chia nhỏ file.`);
  }
}

/**
 * Bảng Word có ô gộp (colspan/rowspan): Markdown không có ô gộp, chép thẳng thì các hàng lệch cột.
 * Dựng lưới và thêm ô trống vào chỗ ô bị gộp, để mỗi hàng đủ số cột và dữ liệu đúng cột.
 * Chỉ xử lý bảng không lồng bảng khác (HTML của mammoth đơn giản, không có thẻ lạ trong <tr>).
 */
function expandTableSpans(html) {
  const num = (attrs, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*"?(\\d+)"?`, 'i').exec(attrs);
    return m ? Math.max(1, Math.min(1000, Number(m[1]))) : 1;
  };
  return html.replace(/<table\b[^>]*>(?:(?!<table\b)[\s\S])*?<\/table>/g, (table) => {
    if (!/\s(?:col|row)span\s*=/i.test(table)) return table;
    const pending = []; // pending[cột] = { left: số hàng còn bị ô gộp dọc che, tag }
    return table.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (row, trAttrs, inner) => {
      const out = [];
      let col = 0;
      const fillPending = (until) => {
        while (col < until && pending[col]?.left > 0) {
          out.push(`<${pending[col].tag}></${pending[col].tag}>`);
          pending[col].left--;
          col++;
        }
      };
      const cellRe = /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/g;
      let m;
      while ((m = cellRe.exec(inner)) !== null) {
        fillPending(Infinity);
        const [, tag, attrs, content] = m;
        const cs = num(attrs, 'colspan');
        const rs = num(attrs, 'rowspan');
        const clean = attrs.replace(/\s(?:colspan|rowspan)\s*=\s*"?\d+"?/gi, '');
        out.push(`<${tag}${clean}>${content}</${tag}>`);
        for (let k = 0; k < cs; k++) {
          if (k > 0) out.push(`<${tag}></${tag}>`);
          if (rs > 1) pending[col + k] = { left: rs - 1, tag };
        }
        col += cs;
      }
      // Ô gộp dọc ở cuối hàng (sau ô cuối của hàng này).
      for (let c = col; c < pending.length; c++) {
        if (pending[c]?.left > 0) {
          while (col < c) { out.push('<td></td>'); col++; }
          fillPending(c + 1);
        }
      }
      return `<tr${trAttrs}>${out.join('')}</tr>`;
    });
  });
}

/** HTML của mammoth → Markdown, giữ bảng dạng GFM (| … |). */
function htmlToMarkdown(html) {
  const TurndownService = require('turndown');
  const { tables } = require('turndown-plugin-gfm');
  html = expandTableSpans(html);
  // Plugin chỉ đổi bảng có hàng tiêu đề; Word thường không đánh dấu nên coi hàng đầu là tiêu đề.
  html = html.replace(/<table>\s*(?:<tbody>\s*)?<tr>([\s\S]*?)<\/tr>/g, (m, row) =>
    // Hàm thay vì chuỗi: chuỗi thay thế có "$'", "$&" (tiêu đề "US$'000") bị hiểu là mẫu, làm hỏng bảng.
    m.replace(row, () => row.replace(/<td\b/g, '<th').replace(/<\/td>/g, '</th>')));
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  td.use(tables);
  // Không thoát ký tự Markdown (\*, \_, 1\.): bản dịch sẽ đầy dấu chéo ngược. Chữ trong Word hiếm khi trùng cú pháp.
  td.escape = (t) => t;
  // Ô bảng phải nằm trên một dòng: nhiều đoạn / xuống dòng trong ô nối bằng dấu cách.
  td.addRule('cellParagraph', {
    filter: (node) => (node.nodeName === 'P' || node.nodeName === 'BR') && !!node.closest?.('td, th'),
    replacement: (content) => ` ${content.trim()} `,
  });
  // Chỉ số trên/dưới (10<sup>-3</sup>, H<sub>2</sub>O): Turndown mặc định bỏ thẻ, thành "10-3", "H2O".
  // Giữ thẻ: model giữ nguyên khi dịch, file Word đổi sang chỉ số thật (lib/markdown-parser).
  td.addRule('supSub', {
    filter: ['sup', 'sub'],
    replacement: (content, node) => {
      const tag = node.nodeName.toLowerCase();
      return content.trim() ? `<${tag}>${content}</${tag}>` : '';
    },
  });
  td.addRule('cellList', {
    filter: (node) => node.nodeName === 'LI' && !!node.closest?.('td, th'),
    replacement: (content) => ` • ${content.trim()} `,
  });
  // Dấu | có sẵn trong chữ: giữ chỗ trước, trong hàng bảng thoát thành \| để không tạo cột ma.
  const PIPE = '\uE020';
  return td.turndown(html.replace(/\|/g, PIPE))
    .split('\n').map(l => (l.startsWith('|') ? l.replace(/[ \t]{2,}/g, ' ').replaceAll(PIPE, '\\|') : l.replaceAll(PIPE, '|'))).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

function validateOptions(opts) {
  const model = getModel(opts.modelId);
  if (!model || !model.enabled) throw new UserError('Model không hợp lệ hoặc đang tắt.');
  if (!LANG_SET.has(opts.targetLang)) throw new UserError('Ngôn ngữ đích không hợp lệ.');
  if (opts.sourceLang !== 'auto' && !LANG_SET.has(opts.sourceLang)) throw new UserError('Ngôn ngữ nguồn không hợp lệ.');
  if (opts.sourceLang === opts.targetLang) throw new UserError('Ngôn ngữ nguồn và ngôn ngữ đích giống nhau. Hãy chọn ngôn ngữ đích khác.');
  if (!MODES.includes(opts.mode)) throw new UserError('Chế độ dịch không hợp lệ.');
  // Chuyên ngành lạ thì dùng mặc định (worker cũng làm vậy), không lưu chuỗi tuỳ ý vào database.
  if (!/^[\w-]{1,64}$/.test(opts.templateId || '')) opts.templateId = 'default';
  const g = parseGlossary(opts.glossary);
  if (g.error) throw new UserError(g.error);
  opts.glossary = g.pairs;
  return model;
}

const HELD_MESSAGE = 'Số dư đang giữ cho các việc chờ và đang chạy. Hãy đợi xong bớt hoặc nạp thêm credit.';

/**
 * Tạo job.
 * @param {object} user  dòng users
 * @param {object} input { kind: 'file', fileName, buffer } | { kind: 'text', text }
 * @param {object} opts  { modelId, targetLang, sourceLang, mode, templateId, requestId?, skipFurniture?, glossary? (chuỗi, mỗi dòng "gốc = dịch") }
 */
async function createJob(user, input, opts) {
  if (user.is_blocked) throw new UserError('Tài khoản đang bị khoá.');
  if (user.balance_micro <= 0) throw new UserError('Số dư credit đã hết. Vui lòng nạp thêm.');
  const model = validateOptions(opts);
  // Kiểm sơ bộ hạn mức trước khi đọc PDF/Word (tốn CPU/RAM): đủ MAX_ACTIVE_JOBS thì từ chối ngay.
  // Lần kiểm chính xác vẫn nằm trong transaction bên dưới.
  const active = getDb().prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(user.id).n;
  if (active >= MAX_ACTIVE_JOBS) {
    throw new UserError(`Bạn đang có ${active} tài liệu chờ dịch. Đợi bớt rồi tải thêm (tối đa ${MAX_ACTIVE_JOBS}).`);
  }

  let kind, fileName, units = [], chars = 0, ext = '';
  // Thư mục tạm nằm trong DATA_DIR (cùng ổ với data/jobs): chuyển file gốc vào job bằng rename tức thì,
  // và retention.cleanupDirs dọn được bản sót khi tiến trình web chết giữa chừng (os.tmpdir() thì không ai dọn).
  const tmpRoot = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'dich-'));
  let srcPath = null;
  let dir = null;
  const maxUnits = Number(getSetting('max_pdf_pages')) || 500;

  try {
    if (input.kind === 'text') {
      const text = String(input.text || '').trim();
      if (text.length < 2) throw new UserError('Hãy dán văn bản cần dịch.');
      // SQLite cắt chuỗi tại NUL: phần sau ký tự này sẽ mất mà khách vẫn trả tiền theo độ dài.
      if (text.includes('\u0000')) throw new UserError('Văn bản có ký tự không hợp lệ (NUL). Hãy dán lại văn bản thuần.');
      if (text.length > 200_000) throw new UserError('Văn bản quá dài (tối đa 200.000 ký tự). Hãy tải lên dạng file.');
      kind = 'text';
      // Không lấy chữ trong văn bản làm tên: tên job được giữ lâu dài để tính tiền.
      fileName = `Văn bản dán (${text.length.toLocaleString('vi-VN')} ký tự)`;
      units = chunkMarkdown(text).map(s => ({ source: s }));
      chars = text.length;
    } else {
      const maxMb = Number(getSetting('max_upload_mb')) || 50;
      if (input.buffer.length > maxMb * 1024 * 1024) throw new UserError(`File quá lớn (tối đa ${maxMb} MB).`);
      // Cắt tên dài nhưng giữ đuôi file: tên 250 ký tự ".pdf" không bị báo sai định dạng.
      const base = path.basename(input.fileName || 'tai-lieu');
      ext = path.extname(base).toLowerCase().slice(0, 10);
      fileName = base.length > 200 ? base.slice(0, 200 - ext.length) + ext : base;
      const supported = ext === '.pdf' || ext === '.docx' || ext === '.txt' || ext === '.md' || IMAGE_TYPES[ext];
      if (!supported) throw new UserError('Định dạng chưa hỗ trợ. Hãy dùng PDF, DOCX, JPG, PNG, WEBP, TXT, MD.');
      if (IMAGE_TYPES[ext]) {
        if (input.buffer.length > MAX_IMAGE_BYTES) throw new UserError('Ảnh quá lớn (tối đa 4 MB). Hãy giảm kích thước ảnh.');
        if (!imageMatches(input.buffer, ext)) throw new UserError('File ảnh hỏng hoặc không đúng định dạng theo đuôi file. Hãy kiểm tra lại.');
      }
      // Chỉ ghi ra đĩa định dạng phải đọc từ file (pdfinfo, mammoth, worker); TXT/MD đọc thẳng từ bộ nhớ.
      if (ext !== '.txt' && ext !== '.md') {
        srcPath = path.join(tmpDir, 'source' + ext);
        fs.writeFileSync(srcPath, input.buffer);
      }

      if (ext === '.pdf') {
        kind = 'pdf';
        const pages = await pdfPageCount(srcPath);
        const maxPages = Number(getSetting('max_pdf_pages')) || 500;
        if (pages < 1) throw new UserError('PDF không có trang nào.');
        if (pages > maxPages) throw new UserError(`PDF có ${pages} trang, vượt giới hạn ${maxPages} trang mỗi lần.`);
        units = Array.from({ length: pages }, () => ({ source: null }));
      } else if (IMAGE_TYPES[ext]) {
        kind = 'image';
        units = [{ source: null }];
      } else if (ext === '.docx') {
        kind = 'docx';
        const md = await docxToMarkdown(srcPath);
        if (!md.trim()) throw new UserError('File Word không có chữ để dịch.');
        // Chỉ có ảnh (bản scan dán vào Word): không dịch được chữ trong ảnh ở dạng DOCX, đừng tính tiền "[Hình ảnh]".
        if (!md.replace(/\[Hình ảnh\]/g, '').trim()) {
          throw new UserError('File Word chỉ có hình ảnh, không có chữ. Hãy lưu (in) ra PDF rồi tải lên để AI đọc chữ trong ảnh.');
        }
        assertTextSize(md, maxUnits);
        units = chunkMarkdown(md).map(s => ({ source: s }));
        chars = md.length;
      } else if (ext === '.txt' || ext === '.md') {
        kind = 'text';
        const text = decodeText(input.buffer);
        if (text.includes('\u0000')) throw new UserError('File không phải văn bản thuần. Hãy kiểm tra lại đuôi file.');
        assertTextSize(text, maxUnits);
        units = chunkMarkdown(text).map(s => ({ source: s }));
        chars = text.length;
      }
    }

    if (!units.length) throw new UserError('Không có nội dung để dịch.');
    // Giới hạn số phần cho mọi loại tài liệu (PDF đã kiểm tra số trang ở trên), cùng mức max_pdf_pages.
    if (units.length > maxUnits) {
      throw new UserError(`Tài liệu quá dài (${units.length} phần, tối đa ${maxUnits} phần mỗi lần). Hãy chia nhỏ file.`);
    }
    if (model.vision === 0 && (kind === 'pdf' || kind === 'image')) {
      throw new UserError(`${model.label} không đọc được ảnh. Hãy chọn model khác cho PDF/ảnh.`);
    }

    const estimate = estimateMicro({
      kind, units: units.length, chars, bilingual: opts.mode !== 'clean', model,
    });

    // Chỉ PDF/ảnh cần giữ file gốc cho worker; DOCX/TXT đã nằm trong job_units.source_text.
    const keepFile = srcPath && (kind === 'pdf' || kind === 'image');
    const jobId = tx((d) => {
      // Đọc lại tài khoản trong transaction: trong lúc đọc PDF/Word (vài giây) tài khoản có thể vừa bị khoá
      // hoặc vừa tiêu hết credit ở job khác.
      const fresh = d.prepare('SELECT balance_micro, is_blocked FROM users WHERE id = ?').get(user.id);
      if (!fresh || fresh.is_blocked) throw new UserError('Tài khoản đang bị khoá.');
      if (fresh.balance_micro <= 0) throw new UserError('Số dư credit đã hết. Vui lòng nạp thêm.');
      // Tài liệu dài hơn số dư vẫn nhận (hết credit thì dừng, nạp thêm rồi Dịch tiếp), miễn là các việc đang chờ
      // và đang chạy chưa giữ hết số dư.
      if (fresh.balance_micro <= reservedMicro(d, user.id)) throw new UserError(HELD_MESSAGE);
      // Mỗi tài khoản tối đa MAX_ACTIVE_JOBS tài liệu đang chờ/đang dịch: không ai chiếm hết hàng đợi và đĩa.
      const { n } = d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(user.id);
      if (n >= MAX_ACTIVE_JOBS) {
        throw new UserError(`Bạn đang có ${n} tài liệu chờ dịch. Đợi bớt rồi tải thêm (tối đa ${MAX_ACTIVE_JOBS}).`);
      }
      const r = d.prepare(
        `INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
           input_price_per_m, output_price_per_m, units_total, estimate_micro, request_id,
           skip_furniture, glossary_json, queued_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).run(user.id, kind, fileName, model.id, opts.targetLang, opts.sourceLang, opts.mode,
        opts.templateId || 'default', model.input_price_per_m, model.output_price_per_m, units.length, estimate,
        opts.requestId || null, opts.skipFurniture && keepFile ? 1 : 0,
        opts.glossary?.length ? JSON.stringify(opts.glossary) : null);
      const id = Number(r.lastInsertRowid);
      const ins = d.prepare('INSERT INTO job_units(job_id, idx, source_text) VALUES (?, ?, ?)');
      units.forEach((u, i) => ins.run(id, i, u.source));
      // Đặt file gốc TRƯỚC khi commit: worker chỉ thấy job khi file đã sẵn sàng.
      // Lỗi thì transaction rollback, job không bao giờ vào hàng đợi. rename (cùng ổ DATA_DIR) tức thì,
      // không giữ khoá ghi SQLite trong lúc chép file 50 MB.
      dir = jobDir(id);
      fs.rmSync(dir, { recursive: true, force: true }); // thư mục sót lại từ lần tạo job hỏng cùng số
      fs.mkdirSync(dir, { recursive: true });
      if (keepFile) fs.renameSync(srcPath, path.join(dir, 'source' + ext));
      return id;
    });
    return { jobId, estimateMicro: estimate, units: units.length };
  } catch (err) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function getJobForUser(jobId, userId, isAdmin = false) {
  const job = getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job || (job.user_id !== userId && !isAdmin)) return null;
  return job;
}

module.exports = { createJob, getJobForUser, chunkMarkdown, htmlToMarkdown, LANGUAGES, MODES, UserError, MAX_ACTIVE_JOBS, HELD_MESSAGE, assertDocxSize };

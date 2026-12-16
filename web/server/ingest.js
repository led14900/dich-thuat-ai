/**
 * ingest.js — nhận file/văn bản người dùng gửi lên, cắt thành các "đơn vị"
 * (trang PDF, ảnh, đoạn văn bản) và tạo job ở trạng thái queued.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { getDb, tx, jobDir, getSetting } = require('./db');
const { getModel, estimateMicro } = require('./billing');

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

/** Cắt Markdown theo đoạn (dòng trống), không cắt giữa đoạn trừ khi một đoạn quá dài. */
function chunkMarkdown(md, max = CHUNK_CHARS) {
  const paras = md.replace(/\r\n/g, '\n').split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = '';
  const push = () => { if (cur.trim()) chunks.push(cur.trim()); cur = ''; };
  for (let p of paras) {
    while (p.length > max) {
      // Đoạn quá dài: cắt sau dấu câu (kể cả 。！？ của tiếng Trung/Nhật) hoặc xuống dòng gần nhất
      // trước giới hạn; không có thì sau dấu cách; vẫn không có thì cắt cứng đúng max ký tự.
      // end là vị trí kết thúc (không gồm), luôn ≤ max.
      const at = (needle) => { const i = p.lastIndexOf(needle, max - needle.length); return i < 0 ? -1 : i + needle.length; };
      let end = Math.max(at('. '), at('\n'), at('。'), at('！'), at('？'));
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
    if (/password|Incorrect/i.test(String(err.stderr || err.message))) {
      throw new UserError('PDF có mật khẩu. Hãy gỡ mật khẩu rồi tải lại.');
    }
    throw new UserError('Không đọc được file PDF (file hỏng hoặc không phải PDF).');
  }
}

async function docxToMarkdown(file) {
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
  return htmlToMarkdown(html).replace(/!\[[^\]]*\]\(HINHANH\)/g, '[Hình ảnh]');
}

/** HTML của mammoth → Markdown, giữ bảng dạng GFM (| … |). */
function htmlToMarkdown(html) {
  const TurndownService = require('turndown');
  const { tables } = require('turndown-plugin-gfm');
  // Plugin chỉ đổi bảng có hàng tiêu đề; Word thường không đánh dấu nên coi hàng đầu là tiêu đề.
  html = html.replace(/<table>\s*(?:<tbody>\s*)?<tr>([\s\S]*?)<\/tr>/g, (m, row) => m.replace(row, row.replace(/<td\b/g, '<th').replace(/<\/td>/g, '</th>')));
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  td.use(tables);
  // Không thoát ký tự Markdown (\*, \_, 1\.): bản dịch sẽ đầy dấu chéo ngược. Chữ trong Word hiếm khi trùng cú pháp.
  td.escape = (t) => t;
  // Ô bảng phải nằm trên một dòng: nhiều đoạn / xuống dòng trong ô nối bằng dấu cách.
  td.addRule('cellParagraph', {
    filter: (node) => (node.nodeName === 'P' || node.nodeName === 'BR') && !!node.closest?.('td, th'),
    replacement: (content) => ` ${content.trim()} `,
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
  if (!MODES.includes(opts.mode)) throw new UserError('Chế độ dịch không hợp lệ.');
  // Chuyên ngành lạ thì dùng mặc định (worker cũng làm vậy), không lưu chuỗi tuỳ ý vào database.
  if (!/^[\w-]{1,64}$/.test(opts.templateId || '')) opts.templateId = 'default';
  return model;
}

/**
 * Tạo job.
 * @param {object} user  dòng users
 * @param {object} input { kind: 'file', fileName, buffer } | { kind: 'text', text }
 * @param {object} opts  { modelId, targetLang, sourceLang, mode, templateId }
 */
async function createJob(user, input, opts) {
  if (user.is_blocked) throw new UserError('Tài khoản đang bị khoá.');
  if (user.balance_micro <= 0) throw new UserError('Số dư credit đã hết. Vui lòng nạp thêm.');
  const model = validateOptions(opts);

  let kind, fileName, units = [], chars = 0, ext = '';
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'dich-'));
  let srcPath = null;
  let dir = null;

  try {
    if (input.kind === 'text') {
      const text = String(input.text || '').trim();
      if (text.length < 2) throw new UserError('Hãy dán văn bản cần dịch.');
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
      srcPath = path.join(tmpDir, 'source' + ext);
      fs.writeFileSync(srcPath, input.buffer);

      if (ext === '.pdf') {
        kind = 'pdf';
        const pages = await pdfPageCount(srcPath);
        const maxPages = Number(getSetting('max_pdf_pages')) || 500;
        if (pages < 1) throw new UserError('PDF không có trang nào.');
        if (pages > maxPages) throw new UserError(`PDF có ${pages} trang, vượt giới hạn ${maxPages} trang mỗi lần.`);
        units = Array.from({ length: pages }, () => ({ source: null }));
      } else if (IMAGE_TYPES[ext]) {
        kind = 'image';
        if (input.buffer.length > MAX_IMAGE_BYTES) throw new UserError('Ảnh quá lớn (tối đa 4 MB). Hãy giảm kích thước ảnh.');
        units = [{ source: null }];
      } else if (ext === '.docx') {
        kind = 'docx';
        const md = await docxToMarkdown(srcPath);
        if (!md.trim()) throw new UserError('File Word không có chữ để dịch.');
        units = chunkMarkdown(md).map(s => ({ source: s }));
        chars = md.length;
      } else if (ext === '.txt' || ext === '.md') {
        kind = 'text';
        const text = input.buffer.toString('utf8');
        if (text.includes('\u0000')) throw new UserError('File không phải văn bản thuần. Hãy kiểm tra lại đuôi file.');
        units = chunkMarkdown(text).map(s => ({ source: s }));
        chars = text.length;
      } else {
        throw new UserError('Định dạng chưa hỗ trợ. Hãy dùng PDF, DOCX, JPG, PNG, WEBP, TXT.');
      }
    }

    if (!units.length) throw new UserError('Không có nội dung để dịch.');
    // Giới hạn số phần cho mọi loại tài liệu (PDF đã kiểm tra số trang ở trên), cùng mức max_pdf_pages.
    const maxUnits = Number(getSetting('max_pdf_pages')) || 500;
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
      // Mỗi tài khoản tối đa MAX_ACTIVE_JOBS tài liệu đang chờ/đang dịch: không ai chiếm hết hàng đợi và đĩa.
      const { n } = d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')").get(user.id);
      if (n >= MAX_ACTIVE_JOBS) {
        throw new UserError(`Bạn đang có ${n} tài liệu chờ dịch. Đợi bớt rồi tải thêm (tối đa ${MAX_ACTIVE_JOBS}).`);
      }
      const r = d.prepare(
        `INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
           input_price_per_m, output_price_per_m, units_total, estimate_micro)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(user.id, kind, fileName, model.id, opts.targetLang, opts.sourceLang, opts.mode,
        opts.templateId || 'default', model.input_price_per_m, model.output_price_per_m, units.length, estimate);
      const id = Number(r.lastInsertRowid);
      const ins = d.prepare('INSERT INTO job_units(job_id, idx, source_text) VALUES (?, ?, ?)');
      units.forEach((u, i) => ins.run(id, i, u.source));
      // Ghi file gốc TRƯỚC khi commit: worker chỉ thấy job khi file đã sẵn sàng.
      // Copy lỗi thì transaction rollback, job không bao giờ vào hàng đợi.
      dir = jobDir(id);
      fs.rmSync(dir, { recursive: true, force: true }); // thư mục sót lại từ lần tạo job hỏng cùng số
      fs.mkdirSync(dir, { recursive: true });
      if (keepFile) fs.copyFileSync(srcPath, path.join(dir, 'source' + ext));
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

module.exports = { createJob, getJobForUser, chunkMarkdown, LANGUAGES, MODES, UserError };

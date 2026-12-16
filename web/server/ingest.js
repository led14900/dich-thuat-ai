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

class UserError extends Error { constructor(m) { super(m); this.name = 'UserError'; } }

/** Cắt Markdown theo đoạn (dòng trống), không cắt giữa đoạn trừ khi một đoạn quá dài. */
function chunkMarkdown(md, max = CHUNK_CHARS) {
  const paras = md.replace(/\r\n/g, '\n').split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = '';
  const push = () => { if (cur.trim()) chunks.push(cur.trim()); cur = ''; };
  for (let p of paras) {
    while (p.length > max) {
      // Đoạn quá dài: cắt tại dấu câu gần nhất trước giới hạn.
      let cut = Math.max(p.lastIndexOf('. ', max), p.lastIndexOf('\n', max));
      if (cut < max * 0.5) cut = max;
      push();
      chunks.push(p.slice(0, cut + 1).trim());
      p = p.slice(cut + 1).trim();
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
  const { value } = await mammoth.convertToMarkdown({ path: file });
  // mammoth thoát mọi ký tự đặc biệt bằng "\", làm bản dịch đầy dấu chéo ngược.
  return value.replace(/\\([.\-()!#+_*[\]])/g, '$1').replace(/!\[[^\]]*\]\(data:[^)]*\)/g, '[Hình ảnh]');
}

function validateOptions(opts) {
  const model = getModel(opts.modelId);
  if (!model || !model.enabled) throw new UserError('Model không hợp lệ hoặc đang tắt.');
  if (!LANG_SET.has(opts.targetLang)) throw new UserError('Ngôn ngữ đích không hợp lệ.');
  if (opts.sourceLang !== 'auto' && !LANG_SET.has(opts.sourceLang)) throw new UserError('Ngôn ngữ nguồn không hợp lệ.');
  if (!MODES.includes(opts.mode)) throw new UserError('Chế độ dịch không hợp lệ.');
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
      fileName = path.basename(input.fileName || 'tai-lieu').slice(0, 200);
      ext = path.extname(fileName).toLowerCase();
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
        units = chunkMarkdown(text).map(s => ({ source: s }));
        chars = text.length;
      } else {
        throw new UserError('Định dạng chưa hỗ trợ. Hãy dùng PDF, DOCX, JPG, PNG, WEBP, TXT.');
      }
    }

    if (!units.length) throw new UserError('Không có nội dung để dịch.');
    if (model.vision === 0 && (kind === 'pdf' || kind === 'image')) {
      throw new UserError(`${model.label} không đọc được ảnh. Hãy chọn model khác cho PDF/ảnh.`);
    }

    const estimate = estimateMicro({
      kind, units: units.length, chars, bilingual: opts.mode !== 'clean', model,
    });

    const jobId = tx((d) => {
      const r = d.prepare(
        `INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
           input_price_per_m, output_price_per_m, units_total, estimate_micro)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(user.id, kind, fileName, model.id, opts.targetLang, opts.sourceLang, opts.mode,
        opts.templateId || 'default', model.input_price_per_m, model.output_price_per_m, units.length, estimate);
      const id = Number(r.lastInsertRowid);
      const ins = d.prepare('INSERT INTO job_units(job_id, idx, source_text) VALUES (?, ?, ?)');
      units.forEach((u, i) => ins.run(id, i, u.source));
      return id;
    });

    const dir = jobDir(jobId);
    fs.mkdirSync(dir, { recursive: true });
    if (srcPath) fs.copyFileSync(srcPath, path.join(dir, 'source' + ext));
    return { jobId, estimateMicro: estimate, units: units.length };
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

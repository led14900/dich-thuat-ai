/**
 * worker — tiến trình chạy nền xử lý hàng đợi dịch.
 *
 * Chạy riêng với web (npm run worker) để một tài liệu 500 trang không làm
 * nghẽn server web. Tái sử dụng nguyên phần dịch của app desktop trong ../lib:
 * OpenAICompatibleProvider (gọi AI), prompt-templates, DocxGenerator (xuất Word).
 */
const fs = require('fs');
const path = require('path');

// ../lib (code app desktop) cần thư viện docx; cho nó tìm trong web/node_modules.
// Làm trong code thay vì NODE_PATH=... ở package.json để chạy được cả trên Windows.
process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
require('../server/env').loadEnv();
// Chạy worker từ thư mục khác web/ mà chưa đặt DATA_DIR: vẫn dùng web/data như web (db.js tính theo cwd).
if (!process.env.DATA_DIR) process.env.DATA_DIR = path.join(__dirname, '..', 'data');
const { execFile } = require('child_process');
const { promisify } = require('util');

const { getDb, tx, jobDir } = require('../server/db');
const retention = require('../server/retention');
const { chargeUnit } = require('../server/billing');

const LIB = path.join(__dirname, '..', '..', 'lib');
const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
// Lấy hằng số từ extract-prompt (không qua ai-translate-engine): khỏi nạp provider Vertex/Gemini web không dùng.
const { DEFAULT_EXTRACT_PROMPT, skipPageFurniture, isBlankPageMarker, BLANK_PAGE_DISPLAY } = require(path.join(LIB, 'extract-prompt'));
const PROMPT_TEMPLATES = require(path.join(LIB, 'prompt-templates'));
const DocxGenerator = require(path.join(LIB, 'docx-generator'));
const { withMathRule, buildTranslatePrompt, buildBilingualTranslatePrompt, formatBilingualOutput, splitSourceBlocks, isVerbatimBlock } = require(path.join(LIB, 'providers', 'translate-utils'));
const { buildMarkdown } = require('../server/markdown-export');

const execFileP = promisify(execFile);

const BASE_URL = process.env.AI_BASE_URL;
const API_KEY = process.env.AI_API_KEY;
/** Biến môi trường số nguyên trong [min, max]; trống thì mặc định, sai thì dừng worker với thông báo rõ. */
function intEnv(name, def, min, max) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === '') return def;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    console.error(`[worker] ${name}=${raw} không hợp lệ (cần số nguyên ${min}–${max}).`);
    process.exit(1);
  }
  return n;
}
const JOB_CONCURRENCY = intEnv('WORKER_JOB_CONCURRENCY', 2, 1, 32);
// Video chạy lâu (có khi hàng giờ): mỗi lúc chỉ một video, luôn còn chỗ cho tài liệu khi worker chạy từ 2 việc trở lên.
const MAX_RUNNING_VIDEOS = 1;
const UNIT_CONCURRENCY = intEnv('WORKER_UNIT_CONCURRENCY', 3, 1, 32);
// Trần token ra cho mỗi lượt gọi AI. Mặc định 16384: đo thực tế trang A4 dày nhất (bảng, công thức) chỉ tới
// ~1,6–3,6k token kể cả suy nghĩ, nên trần này chỉ chặn model chạy lặp tốn tiền. 0 = dùng mặc định của lib (65535).
const MAX_OUTPUT_TOKENS = intEnv('WORKER_MAX_OUTPUT_TOKENS', 16384, 0, 1_000_000);
// "omit": không gửi tham số (proxy/model không nhận reasoning_effort). Giá trị khác, kể cả "none"
// (tắt suy nghĩ ở Gemini 2.5/3), gửi nguyên: bỏ trường đi thì model lại suy nghĩ ở mức mặc định, tốn hơn.
const REASONING_EFFORT = (process.env.AI_REASONING_EFFORT || 'low').trim().toLowerCase();
const RENDER_DPI = intEnv('PDF_RENDER_DPI', 150, 72, 600);
const POLL_MS = 2000;
// Đặt khi nhận SIGTERM/SIGINT: các lane ngừng nhận trang mới, job dở quay về hàng đợi.
let stopping = false;
// Đặt khi không ghi được trạng thái job: thoát mã lỗi để Docker khởi động lại worker.
let fatalExit = false;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Câu lệnh SQLite dùng lại trong các vòng lặp nóng (jobState mỗi 500 ms, ghi phần hiện dần, đổi trạng thái trang).
// Gắn theo đối tượng kết nối: getDb() mở kết nối mới (sau lỗi khởi tạo, hay trong test) thì không dùng nhầm câu lệnh cũ.
const stmtCache = new WeakMap();
function stmt(sql) {
  const d = getDb();
  let m = stmtCache.get(d);
  if (!m) { m = new Map(); stmtCache.set(d, m); }
  let st = m.get(sql);
  if (!st) { st = d.prepare(sql); m.set(sql, st); }
  return st;
}

/**
 * Model Gemini 3/4 luôn suy nghĩ và token suy nghĩ tính vào token ra — tức
 * là vào tiền của khách. Dịch không cần suy luận sâu nên hạ xuống "low".
 * Đừng đặt "minimal": model GPT trả lỗi 400 với mức này (chỉ nhận low trở lên); đo thực tế
 * model Gemini mặc định cũng không tốn token suy nghĩ ở "low" nên "minimal" không rẻ hơn.
 */
class ProxyProvider extends OpenAICompatibleProvider {
  _buildBaseChatBody(messages) {
    const body = super._buildBaseChatBody(messages);
    if (REASONING_EFFORT && REASONING_EFFORT !== 'omit') body.reasoning_effort = REASONING_EFFORT;
    return body;
  }
}

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

/** Lỗi do worker tự đặt câu chữ: an toàn để hiện cho khách và ghi vào file xuất. */
function unitError(message, code) {
  const e = new Error(message);
  e.safe = true;
  if (code) e.code = code;
  return e;
}

/**
 * Câu báo lỗi cho khách (lưu vào job_units.error, hiện trên web và trong file Markdown).
 * Lỗi thô của proxy có thể kèm nội dung phản hồi, tên model nội bộ, thậm chí một đoạn tài liệu:
 * chỉ ghi log máy chủ, khách nhận câu ngắn theo loại lỗi.
 */
function customerError(err) {
  const m = String(err?.message || err || '');
  if (err?.safe) return m.slice(0, 500);
  // Lỗi "dừng sớm" của lib viết cho người dùng app desktop (nhắc finish_reason, đổi endpoint): khách web nhận câu ngắn.
  if (/dừng sớm khi/.test(m) && !/máy chủ báo lỗi giữa luồng/.test(m)) {
    return /bộ lọc an toàn/.test(m)
      ? 'Bộ lọc an toàn của AI chặn phần này, có thể là chặn nhầm. Bấm "Dịch tiếp" để thử lại hoặc chọn model khác.'
      : 'AI dừng giữa chừng khi xử lý phần này. Bấm "Dịch tiếp" để thử lại hoặc chọn model khác.';
  }
  const status = (m.match(/(?:stream error|HTTP)\s+(\d{3})/) || [])[1];
  if (status === '429') return 'AI đang quá tải nên chưa dịch được phần này. Bấm "Dịch tiếp" để thử lại.';
  if (!status && /timeout|timed out|aborted|ECONNRESET|ETIMEDOUT|ECONNREFUSED|fetch failed|socket|network/i.test(m)) {
    return 'Mất kết nối tới AI khi dịch phần này. Bấm "Dịch tiếp" để thử lại.';
  }
  return `AI không xử lý được phần này${status ? ` (mã lỗi ${status})` : ''}. Bấm "Dịch tiếp" để thử lại.`;
}

/** Ước lượng token khi proxy không trả usage — để không bao giờ dịch miễn phí ngoài ý muốn. */
function fallbackUsage(promptChars, outChars, images = 0) {
  return {
    inputTokens: Math.ceil(promptChars / 3) + images * 1300,
    outputTokens: Math.ceil(outChars / 3),
    estimated: true,
  };
}

function addUsage(a, b) {
  const r = {
    inputTokens: (a.inputTokens || 0) + (b.inputTokens || 0),
    outputTokens: (a.outputTokens || 0) + (b.outputTokens || 0),
  };
  // Giữ cờ ước tính tới sổ cái để phân biệt với usage thật.
  if (a.estimated || b.estimated) r.estimated = true;
  return r;
}

/** Usage proxy trả về; trường nào thiếu / không hợp lệ thì ước lượng riêng trường đó. */
function usageOf(stats, promptChars, outText, images) {
  const outLen = (outText || '').length;
  const est = fallbackUsage(promptChars, outLen, images);
  const ok = (v) => Number.isFinite(v) && v >= 0;
  const inOk = ok(stats?.inputTokens) && stats.inputTokens > 0;
  // Có chữ trả về mà 0 token ra là thiếu số liệu, không phải miễn phí.
  const outOk = ok(stats?.outputTokens) && (stats.outputTokens > 0 || outLen === 0);
  if (inOk && outOk) return { inputTokens: Math.round(stats.inputTokens), outputTokens: Math.round(stats.outputTokens) };
  return {
    inputTokens: inOk ? Math.round(stats.inputTokens) : est.inputTokens,
    outputTokens: outOk ? Math.round(stats.outputTokens) : est.outputTokens,
    estimated: true,
  };
}

const MAX_RENDER_PX = 2000;

// sharp (libvips, có sẵn bản dựng cho Linux): thu nhỏ ảnh khách tải lên. Thiếu thì gửi ảnh gốc như trước.
let sharp = null;
try { sharp = require('sharp'); } catch { /* không có sharp: bỏ qua bước thu nhỏ */ }

/**
 * Ảnh khách tải lên (ảnh chụp điện thoại 4000×3000...) thu về cạnh dài MAX_RENDER_PX như trang PDF:
 * AI đọc chữ không cần hơn, ảnh to chỉ tốn token ảnh và dễ vượt trần kích thước request của proxy.
 * Xoay theo EXIF (ảnh chụp dọc) để AI đọc đúng chiều. Ảnh đã nhỏ và không cần xoay thì giữ nguyên byte gốc.
 */
async function shrinkImage(buf) {
  if (!sharp) return buf;
  try {
    const meta = await sharp(buf, { failOn: 'none' }).metadata();
    const long = Math.max(meta.width || 0, meta.height || 0);
    const rotated = (meta.orientation || 1) > 1;
    if (!long || (long <= MAX_RENDER_PX && !rotated)) return buf;
    return await sharp(buf, { failOn: 'none' })
      .rotate()
      .resize({ width: MAX_RENDER_PX, height: MAX_RENDER_PX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }) // PNG trong suốt: nền trắng như giấy thay vì nền đen khi sang JPEG
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch (e) {
    // Ảnh lạ sharp không đọc được (đã kiểm tra định dạng lúc tải lên): gửi nguyên ảnh, để AI thử đọc.
    log(`không thu nhỏ được ảnh: ${e.message}`);
    return buf;
  }
}

/**
 * Cạnh dài (pt) của mọi trang PDF: Map số trang → pt. Chạy pdfinfo MỘT lần cho cả file
 * thay vì một tiến trình mỗi trang. Lỗi thì Map rỗng (renderPdfPage sẽ luôn thu về 2000px).
 */
async function pageSizes(pdfPath, first, last) {
  const sizes = new Map();
  try {
    const { stdout } = await execFileP('pdfinfo', ['-f', String(first), '-l', String(Math.max(first, last || first)), pdfPath],
      { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    for (const m of stdout.matchAll(/Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)/g)) {
      sizes.set(Number(m[1]), Math.max(Number(m[2]), Number(m[3])));
    }
  } catch { /* không đọc được kích thước: dùng nhánh thu nhỏ an toàn */ }
  return sizes;
}

/**
 * @param {Promise<Map>|Map} [sizes] kết quả pageSizes() của job (dùng chung giữa các trang);
 *   không truyền thì đọc riêng trang này.
 */
async function renderPdfPage(pdfPath, pageNum, outDir, sizes) {
  const prefix = path.join(outDir, `p${pageNum}`);
  // Render đúng PDF_RENDER_DPI; chỉ thu nhỏ về 2000px khi trang to (A3, bản vẽ). Trước đây luôn ép cạnh dài
  // 2000px nên trang A4 ở 150 DPI (1754px) bị phóng to vô ích, tốn thêm token ảnh mà không thêm chi tiết.
  const longPt = (await (sizes || pageSizes(pdfPath, pageNum, pageNum))).get(pageNum) || 0;
  const cap = !longPt || (longPt / 72) * RENDER_DPI > MAX_RENDER_PX;
  await execFileP('pdftoppm', [
    '-f', String(pageNum), '-l', String(pageNum), '-r', String(RENDER_DPI),
    '-jpeg', '-jpegopt', 'quality=85', ...(cap ? ['-scale-to', String(MAX_RENDER_PX)] : []), '-singlefile', pdfPath, prefix,
  ], { timeout: 120_000 });
  const file = `${prefix}.jpg`;
  const buf = fs.readFileSync(file);
  fs.rmSync(file, { force: true });
  return buf;
}

function extractPromptFor(job) {
  const t = PROMPT_TEMPLATES.find(x => x.id === job.template_id);
  const prompt = withMathRule((t && t.prompt) || DEFAULT_EXTRACT_PROMPT);
  return job.skip_furniture ? skipPageFurniture(prompt) : prompt;
}

/**
 * Tuỳ chọn prompt bước dịch: dòng chuyên ngành của mẫu đã chọn (áp dụng cho mọi loại tài liệu,
 * kể cả Word/TXT/văn bản dán), bảng thuật ngữ khách nhập và bản prompt gọn kèm quy ước dịch chuyên nghiệp.
 */
function translateOptsFor(job) {
  const t = PROMPT_TEMPLATES.find(x => x.id === job.template_id);
  return { domainHint: (t && t.translateHint) || '', conventions: true, glossary: parseSections(job.glossary_json) };
}

/**
 * Phần dịch chưa trọn (song ngữ bỏ sót khối, phản hồi bị cắt, gói dữ liệu lỗi): không đánh dấu xong.
 * Như phần lỗi: không trừ tiền lúc này, giữ nguồn để "Dịch tiếp" làm lại. Token đã tiêu (usage) được
 * cộng dồn vào extract_usage và tính một lần khi phần này dịch xong (giống token bước đọc ảnh).
 * partialSections: bản song ngữ đã có (khớp từng khối nguồn), để lần sau chỉ dịch các khối còn thiếu.
 */
function incompleteError(message, usage, partialSections = null) {
  const e = unitError(message, 'INCOMPLETE');
  e.usage = usage;
  e.partialSections = partialSections;
  return e;
}

const INCOMPLETE_TAIL = 'Bấm "Dịch tiếp" để dịch nốt; token đã dùng được tính khi phần này dịch xong.';

/** Khối không có chữ cái nào (---, số, ký hiệu): model bỏ qua thì dùng nguyên văn, không coi là thiếu. */
const hasLetters = (t) => /\p{L}/u.test(t);

/** Bản song ngữ đã lưu của lần trước khớp đúng từng khối nguồn: dùng được để chỉ dịch các khối thiếu. */
function partialFor(unit, blocks) {
  if (!unit.sections_json) return null;
  let p;
  try { p = JSON.parse(unit.sections_json); } catch { return null; }
  if (!Array.isArray(p) || p.length !== blocks.length) return null;
  if (!p.every((x, i) => x && x.original === blocks[i])) return null;
  return p.map(x => ({ original: x.original, translation: String(x.translation || '') }));
}

/**
 * Ghi phần chữ AI đang trả về vào job_units.live_text để trang web hiện dần từng câu.
 * Chỉ ghi phần chữ MỚI (nối vào cuối bằng SQL), không gửi lại cả đoạn đã có mỗi lượt; nhịp ghi 1,2 giây,
 * dày hơn nhịp trang job hỏi /live (1,5 giây) một chút để lần hỏi nào cũng có chữ mới.
 * live_id: mã lượt ghi, trang job dùng để chỉ tải phần chữ mới (api/jobs/[id]/live).
 * stage: 'extract' (đọc trang) | 'translate'.
 */
const LIVE_WRITE_MS = 1200;
function liveWriter(jobId, idx, stage) {
  const liveId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  // status = 'running': lượt ghi trễ (hẹn giờ) sau khi trang đã xong thì bỏ qua.
  const reset = stmt("UPDATE job_units SET live_text = '', live_stage = ?, live_id = ? WHERE job_id = ? AND idx = ? AND status = 'running'");
  const append = stmt("UPDATE job_units SET live_text = COALESCE(live_text, '') || ? WHERE job_id = ? AND idx = ? AND status = 'running' AND live_id = ?");
  let pending = '';   // chữ chưa ghi được (lượt ghi lỗi thì giữ lại, lượt sau ghi tiếp)
  let ready = false;  // đã đặt lại live_text cho lượt này
  let last = 0;
  let timer = null;
  let closed = false;
  // Lỗi ghi phần hiện dần (database bận...) chỉ ảnh hưởng hiển thị, không được làm hỏng trang đang dịch.
  const safe = (fn) => { try { fn(); return true; } catch (e) { log(`job #${jobId} ghi live lỗi: ${e.message}`); return false; } };
  const flush = () => {
    timer = null;
    last = Date.now();
    if (closed) return;
    if (!ready) ready = safe(() => reset.run(stage, liveId, jobId, idx));
    if (!ready || !pending) return;
    const part = pending;
    if (safe(() => append.run(part, jobId, idx, liveId))) pending = '';
  };
  flush();
  const write = (chunk) => {
    if (closed) return;
    pending += chunk;
    if (timer) return;
    timer = setTimeout(flush, Math.max(0, LIVE_WRITE_MS - (Date.now() - last)));
  };
  // Gọi khi bước stream kết thúc: huỷ lượt ghi đang hẹn để chữ bước đọc ảnh không đè lên bước dịch.
  write.close = () => { closed = true; if (timer) { clearTimeout(timer); timer = null; } };
  return write;
}

function clearLive(jobId, idx) {
  try {
    stmt('UPDATE job_units SET live_text = NULL, live_stage = NULL, live_id = NULL WHERE job_id = ? AND idx = ?').run(jobId, idx);
  } catch (e) { log(`job #${jobId} xoá live lỗi: ${e.message}`); }
}

/** Stream một lượt gọi AI kèm phần hiện dần; luôn đóng bộ ghi khi xong hay lỗi. */
async function withLive(jobId, idx, stage, fn) {
  const live = liveWriter(jobId, idx, stage);
  try { return await fn(live); } finally { live.close(); }
}

/**
 * Dịch một đơn vị. Trả { markdown, sections, usage } hoặc ném lỗi.
 * ctx.pdfSizes(): Promise<Map> kích thước các trang PDF, đọc một lần cho cả job.
 * ctx.signal: ngắt lượt gọi AI đang chạy khi khách bấm Huỷ hoặc tài khoản bị khoá.
 */
async function translateUnit(job, unit, provider, srcFile, tmpDir, ctx = {}) {
  const bilingual = job.mode !== 'clean';
  let usage = { inputTokens: 0, outputTokens: 0 };
  let sourceMd = unit.source_text;
  // Token đã tiêu ở lần chạy trước (đọc ảnh xong mà bước dịch lỗi, hoặc lượt gọi chưa trọn): cộng lại,
  // phần này xong mới tính tiền một lần.
  if (unit.extract_usage) {
    try { usage = addUsage(usage, JSON.parse(unit.extract_usage)); } catch { /* bản ghi hỏng: bỏ qua */ }
  }

  // Đã có bản trích xuất (lần trước đọc ảnh xong nhưng bước dịch lỗi / worker khởi động lại): không đọc ảnh lại.
  if ((job.kind === 'pdf' || job.kind === 'image') && !sourceMd) {
    if (!srcFile) throw unitError('Không còn file gốc trên máy chủ để dịch tiếp. Hãy tải file lên để dịch lại.', 'NO_SOURCE');
    let img;
    try {
      img = job.kind === 'pdf'
        ? await renderPdfPage(srcFile, unit.idx + 1, tmpDir, ctx.pdfSizes?.())
        : await shrinkImage(fs.readFileSync(srcFile));
    } catch (e) {
      // Lỗi của pdftoppm có đường dẫn trên máy chủ: ghi log, chỉ báo khách câu ngắn.
      log(`job #${job.id} phần ${unit.idx + 1} không render được: ${e.message}`);
      throw unitError(job.kind === 'pdf' ? 'Không đọc được trang PDF này.' : 'Không đọc được file ảnh.');
    }
    // Render trang có thể mất vài giây: khách vừa huỷ / hết credit / worker đang dừng thì không gọi AI đọc ảnh.
    const before = stopCheck(job.id);
    if (before) throw Object.assign(new Error('dừng trước bước đọc ảnh'), { stopReason: before });
    const prompt = extractPromptFor(job);
    const r = await withLive(job.id, unit.idx, 'extract', live => provider.processImageStream(img, prompt, live, { signal: ctx.signal }));
    usage = addUsage(usage, usageOf(r.usageStats, prompt.length, r.text, 1));
    // Đọc trang bị cắt / mất gói dữ liệu: không lưu bản trích xuất thiếu (lib đã nối câu cảnh báo vào text,
    // đem dịch thì cảnh báo thành nội dung). Lần sau đọc lại ảnh.
    if (r.truncationWarning) {
      throw incompleteError(`AI đọc ${job.kind === 'pdf' ? 'trang' : 'ảnh'} này chưa trọn (phản hồi bị cắt hoặc lỗi đường truyền). ${INCOMPLETE_TAIL}`, usage);
    }
    sourceMd = r.text;
    // Lưu bản trích xuất ngay để lỡ bước dịch lỗi thì không phải đọc ảnh lại.
    stmt('UPDATE job_units SET source_text = ?, extract_usage = ? WHERE job_id = ? AND idx = ?')
      .run(sourceMd, JSON.stringify(usage), job.id, unit.idx);
    // Đọc ảnh có thể mất vài chục giây: khách vừa huỷ / hết credit / worker đang dừng thì không gọi tiếp bước dịch.
    // Bản trích xuất và usage đã lưu ở trên, Dịch tiếp sẽ dịch từ đó và tính tiền một lần.
    const stop = stopCheck(job.id);
    if (stop) throw Object.assign(new Error('dừng trước bước dịch'), { stopReason: stop });
  }

  // Trang trắng hoặc chỉ có khoảng trắng: không gọi AI dịch (tốn token cho nội dung rỗng).
  // Nhãn trang trắng của bước đọc trang là tiếng Anh trung lập ([BLANK PAGE]); nhận cả nhãn cũ [Trang trắng]
  // của bản trích xuất đã lưu, và hiện ra cho khách bằng nhãn tiếng Việt như trước.
  // Chỉ PDF/ảnh mới có nhãn trang trắng; văn bản dán/DOCX đúng bằng chữ "[BLANK PAGE]" vẫn là nội dung cần dịch.
  const blankMarker = (job.kind === 'pdf' || job.kind === 'image') && isBlankPageMarker(sourceMd);
  if (!sourceMd || !sourceMd.trim() || blankMarker) {
    // Nhãn trang trắng theo ngôn ngữ đích (đích tiếng Việt: "[Trang trắng]" như trước).
    const blank = DocxGenerator.outputLabels(job.target_lang).blankPage || BLANK_PAGE_DISPLAY;
    return { markdown: sourceMd && sourceMd.trim() ? blank : '', sections: null, usage };
  }

  const topts = translateOptsFor(job);
  // Lần trước song ngữ còn thiếu khối: chỉ gửi các khối thiếu (khỏi trả tiền dịch lại phần đã có).
  const blocks = bilingual ? splitSourceBlocks(sourceMd) : null;
  const partial = bilingual ? partialFor(unit, blocks) : null;
  let todo = null; // chỉ số các khối cần dịch ở lượt này (null = cả phần)
  if (partial) {
    const miss = partial.map((x, i) => (x.translation.trim() ? -1 : i)).filter(i => i >= 0);
    const sub = miss.map(i => blocks[i]);
    const again = splitSourceBlocks(sub.join('\n\n'));
    if (miss.length && again.length === sub.length && again.every((b, k) => b === sub[k])) todo = miss;
  }
  // Cả phần chỉ có code / công thức: dịch xong vẫn y nguyên, không gọi AI.
  if (bilingual && !partial && blocks.length && blocks.every(isVerbatimBlock)) {
    const sections = blocks.map(b => ({ original: b, translation: b }));
    return { markdown: formatBilingualOutput(sections), sections, usage };
  }
  const sendText = todo ? todo.map(i => blocks[i]).join('\n\n') : sourceMd;

  const r = await withLive(job.id, unit.idx, 'translate',
    live => provider.translateTextStream(sendText, job.target_lang, job.source_lang, bilingual, live, { ...topts, signal: ctx.signal }));
  // Ước tính khi proxy không trả usage: theo đúng prompt đã gửi, và token ra chỉ gồm phần dịch
  // (r.text song ngữ có cả nguyên văn do app tự ghép, model không sinh ra phần đó).
  const promptChars = (bilingual
    ? buildBilingualTranslatePrompt(sendText, job.target_lang, job.source_lang, topts)
    : buildTranslatePrompt(sendText, job.target_lang, job.source_lang, topts)).length;
  // Song ngữ: lib thêm một mục cảnh báo (original rỗng) vào cuối khi phản hồi bị cắt; không phải bản dịch.
  const got = r.bilingualSections
    ? r.bilingualSections.filter(x => !(r.truncationWarning && !x.original && x.translation === r.truncationWarning))
    : null;
  const outText = got ? got.map(x => x.translation || '').join('\n\n') : r.text;
  usage = addUsage(usage, usageOf(r.usageStats, promptChars, outText, 0));
  // Trang có chữ mà AI trả về rỗng: coi là lỗi (không tính tiền, Dịch tiếp thử lại), không đánh dấu xong.
  if (!String(r.text || '').trim() && !(got && got.length)) {
    throw unitError('AI trả về bản dịch rỗng cho phần này. Bấm "Dịch tiếp" để thử lại.');
  }

  if (!bilingual) {
    // Bị cắt / mất gói dữ liệu: bản dịch thiếu đuôi, không đánh dấu xong.
    if (r.truncationWarning) {
      throw incompleteError(`AI dịch phần này chưa trọn (phản hồi bị cắt hoặc lỗi đường truyền). ${INCOMPLETE_TAIL}`, usage);
    }
    return { markdown: r.text, sections: null, usage };
  }

  // Song ngữ: ghép bản dịch lượt này vào đúng khối nguồn.
  let sections;
  if (todo) {
    sections = partial.map(x => ({ ...x }));
    todo.forEach((bi, k) => { if (got[k] && got[k].original === blocks[bi]) sections[bi].translation = got[k].translation || ''; });
  } else {
    sections = got.map(x => ({ original: x.original || '', translation: x.translation || '' }));
    // Model bỏ thẻ khối và trả nhiều đoạn hơn bản gốc: ghép theo thứ tự thì bản dịch nằm lệch hàng.
    const extra = sections.filter(x => !x.original.trim() && x.translation.trim());
    if (extra.length && blocks.length === 1) {
      // Chỉ có một khối nguồn: mọi đoạn đều là bản dịch của khối đó.
      sections = [{ original: blocks[0], translation: sections.map(x => x.translation).filter(t => t.trim()).join('\n\n') }];
    } else if (extra.length) {
      throw incompleteError(`AI chia đoạn khác bản gốc nên không ghép được song ngữ. ${INCOMPLETE_TAIL}`, usage);
    }
  }
  // Phản hồi bị cắt: khối dịch cuối cùng có thể dở dang, coi như chưa dịch.
  // Chỉ xét các khối dịch ở lượt này (khối đã xong từ lần trước giữ nguyên).
  if (r.truncationWarning) {
    const idxs = todo || sections.map((_, i) => i);
    for (let k = idxs.length - 1; k >= 0; k--) {
      const x = sections[idxs[k]];
      if (x.translation.trim() && x.translation !== x.original) { x.translation = ''; break; }
    }
  }
  for (const x of sections) {
    if (x.original.trim() && !x.translation.trim() && !hasLetters(x.original)) x.translation = x.original;
  }
  const missing = sections.filter(x => x.original.trim() && !x.translation.trim()).length;
  if (missing > 0 || r.truncationWarning) {
    const total = sections.filter(x => x.original.trim()).length;
    // Chỉ giữ bản dở khi khớp đúng từng khối nguồn (nhánh ghép theo số khối); ghép dự phòng thì dịch lại cả phần.
    const aligned = sections.length === blocks.length && sections.every((x, i) => x.original === blocks[i]);
    throw incompleteError(
      `AI dịch phần này chưa đủ (thiếu ${Math.max(missing, 1)}/${total} đoạn). ${INCOMPLETE_TAIL}`,
      usage, aligned ? sections : null);
  }
  return { markdown: formatBilingualOutput(sections), sections, usage };
}

/** Lỗi do khoá API của CHỦ SITE (hết tiền, sai khoá...) — dừng cả job, không phải lỗi của trang. */
function isFatalProviderError(err) {
  if (err?.safe) return false;
  return /invalid_api_key|key_revoked|key_expired|key_disabled|budget_exhausted|model_not_allowed|model_not_priced|model_not_found|monthly_quota|daily_quota|key_locked|insufficient_quota|account_deactivated|unauthorized|(?:stream error|HTTP)\s+(?:401|403)\b/i
    .test(String(err?.message || err || ''));
}

function jobState(jobId) {
  return stmt(
    'SELECT j.status, j.cancel_requested, u.balance_micro, u.is_blocked FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.id = ?'
  ).get(jobId);
}

/** Lý do phải dừng job ngay (hoặc null): worker dừng, job bị xoá, khách huỷ, tài khoản bị khoá, hết credit. */
function stopCheck(jobId) {
  if (stopping) return 'shutdown';
  const st = jobState(jobId);
  if (!st || st.cancel_requested) return 'cancelled';
  if (st.is_blocked) return 'blocked';
  if (st.balance_micro <= 0) return 'out_of_credit';
  return null;
}

function parseSections(json) {
  if (!json) return undefined;
  try { return JSON.parse(json); } catch { return undefined; } // JSON hỏng: dùng bản dịch thường của trang
}

async function buildOutputs(job) {
  const units = getDb().prepare('SELECT * FROM job_units WHERE job_id = ? ORDER BY idx').all(job.id);
  const dir = jobDir(job.id);
  fs.mkdirSync(dir, { recursive: true });

  const pageResults = units.map(u => ({
    page: u.idx + 1,
    markdown: u.markdown || '',
    bilingualSections: parseSections(u.sections_json),
    skipped: u.status === 'pending' || u.status === 'running',
    error: u.status === 'failed' ? (u.error || 'lỗi') : null,
  }));

  const paged = job.kind === 'pdf' || job.kind === 'image';
  const labels = DocxGenerator.outputLabels(job.target_lang);
  const settings = {
    translateMode: job.mode,
    translateLanguage: job.target_lang,
    outputFont: 'Times New Roman',
    outputFontSize: 12,
    pageSize: 'A4',
    // Nhãn trong file Word theo ngôn ngữ đích (đích tiếng Việt giữ nhãn Việt).
    labelLanguage: job.target_lang,
    // Mỗi unit của DOCX/TXT/văn bản dán là một khối ~4000 ký tự chứ không phải trang gốc:
    // nhãn "Phần", các phần nối liền (không ngắt trang, không chân trang "Phần gốc N").
    unitLabel: paged ? labels.page : labels.part,
    targetLabel: labels.target,
    documentTitle: path.parse(job.file_name || '').name || labels.target,
    documentCreator: 'Dịch AI',
    continuous: !paged,
  };
  // Ghi ra tên tạm rồi đổi tên: người tải về không bao giờ nhận file đang ghi dở.
  // Markdown trước (gần như không lỗi): dựng Word lỗi thì khách vẫn còn bản .md.
  const md = buildMarkdown(units, job);
  fs.writeFileSync(path.join(dir, 'ban-dich.md.tmp'), md);
  fs.renameSync(path.join(dir, 'ban-dich.md.tmp'), path.join(dir, 'ban-dich.md'));

  const docx = path.join(dir, 'ban-dich.docx');
  try {
    await new DocxGenerator(settings).generate(pageResults, docx + '.tmp');
    fs.renameSync(docx + '.tmp', docx);
  } finally {
    fs.rmSync(docx + '.tmp', { force: true });
  }
}

function finishJob(jobId, status, error = null) {
  getDb().prepare(
    `UPDATE jobs SET status = ?, error = ?, finished_at = datetime('now') WHERE id = ?`
  ).run(status, error, jobId);
}

async function runJob(job) {
  log(`job #${job.id} bắt đầu: ${job.kind} ${job.units_total} phần, model ${job.model_id}`);
  let tmpDir = null;
  let stopReason = null;
  let fatal = null;
  let failedCount = 0;
  let failStreak = 0;
  let inFlight = 0;
  // Lý do dừng đầu tiên được giữ: lane khác gặp lỗi sau đó (thường do chính việc dừng) không đè
  // "shutdown" thành "failed" — job phải quay lại hàng đợi khi worker bật lại, không bị đánh dấu lỗi.
  const setStop = (r) => { if (!stopReason) stopReason = r; };
  // Khách bấm Huỷ (hoặc tài khoản bị khoá) giữa lượt gọi AI: ngắt ngay, phần dở về "chưa dịch" và không trừ tiền.
  // Hết credit và worker dừng thì KHÔNG ngắt: trang đang chạy được dịch nốt như trước.
  const ac = new AbortController();
  const watch = setInterval(() => {
    if (ac.signal.aborted) return;
    try {
      const r = stopCheck(job.id);
      if (r === 'cancelled' || r === 'blocked') { setStop(r); ac.abort(); }
    } catch { /* database bận: lần sau */ }
  }, 1000);

  // Toàn bộ vòng đời job nằm trong try: lỗi chuẩn bị (thiếu thư mục...) không làm sập worker.
  try {
    const provider = new ProxyProvider(BASE_URL, API_KEY, job.model_id, MAX_OUTPUT_TOKENS ? { maxTokens: MAX_OUTPUT_TOKENS } : {});
    const dir = jobDir(job.id);
    const srcFile = fs.existsSync(dir)
      ? fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => path.basename(f).startsWith('source'))
      : undefined;
    tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), `job${job.id}-`));
    // Kích thước trang PDF: đọc một lần (lần đầu cần), dùng chung cho mọi trang của lượt chạy này.
    let sizes = null;
    const ctx = { signal: ac.signal, pdfSizes: () => (sizes ||= pageSizes(srcFile, 1, job.units_total)) };

    const pending = getDb().prepare(
      "SELECT * FROM job_units WHERE job_id = ? AND status IN ('pending', 'running') ORDER BY idx"
    ).all(job.id);
    // Mức giữ chỗ cho mỗi trang đang chạy, để chạy song song không làm âm sâu số dư: ước tính lúc tạo job,
    // nâng lên bằng trang đắt nhất đã gặp ở lượt chạy này (tài liệu dày hơn mức trung bình thì giữ chỗ nhiều hơn).
    const unitEst = Math.max(1, Math.ceil((job.estimate_micro || 0) / Math.max(1, job.units_total)));
    let maxUnitCost = 0;
    const reserve = () => Math.max(unitEst, maxUnitCost);

    let cursor = 0;
    async function lane() {
      while (!stopReason && cursor < pending.length) {
        const stop = stopCheck(job.id);
        if (stop) { setStop(stop); break; }
        // Hạn mức âm: chỉ mở trang mới khi số dư > 0 (stopCheck) VÀ đủ giữ chỗ cho mọi trang đang chạy cộng trang
        // mới. Giữ chỗ dựa trên chi phí ƯỚC TÍNH mỗi trang, nên đây không phải giới hạn cứng: trang thật đắt hơn
        // ước tính thì mức âm tối đa ≈ chi phí các trang đang chạy song song (tối đa UNIT_CONCURRENCY trang, mỗi
        // trang tới 2 lượt gọi), cộng phí Cabin trừ cùng số dư lúc đó. Trần token ra mỗi lượt gọi chặn chi phí đó.
        if (inFlight > 0 && (jobState(job.id)?.balance_micro ?? 0) < (inFlight + 1) * reserve()) { await sleep(500); continue; }

        const unit = pending[cursor++];
        inFlight++;
        try {
          stmt("UPDATE job_units SET status = 'running' WHERE job_id = ? AND idx = ?").run(job.id, unit.idx);
          let r;
          try {
            r = await translateUnit(job, unit, provider, srcFile, tmpDir, ctx);
          } catch (err) {
            clearLive(job.id, unit.idx);
            const backToPending = () => stmt("UPDATE job_units SET status = 'pending' WHERE job_id = ? AND idx = ?").run(job.id, unit.idx);
            // Dừng giữa bước đọc ảnh và bước dịch: trang chưa xong, không phải trang lỗi.
            if (err.stopReason) { backToPending(); setStop(err.stopReason); break; }
            if (ac.signal.aborted) { backToPending(); break; } // vừa bị ngắt vì huỷ/khoá: lý do dừng đã ghi ở trên
            // Chưa trọn: lưu token đã tiêu để tính khi phần này xong, giữ bản song ngữ dở để lần sau chỉ dịch phần thiếu.
            // Lỗi thường ở lần thử lại: giữ bản song ngữ dở của lần trước (nếu có), lần sau vẫn chỉ dịch phần thiếu.
            let partialSections;
            if (unit.sections_json) { try { partialSections = JSON.parse(unit.sections_json); } catch { /* bỏ qua */ } }
            if (err.code === 'INCOMPLETE') {
              stmt('UPDATE job_units SET extract_usage = ? WHERE job_id = ? AND idx = ?').run(JSON.stringify(err.usage), job.id, unit.idx);
              partialSections = err.partialSections || undefined;
            }
            log(`job #${job.id} phần ${unit.idx + 1} lỗi: ${String(err.message || err).slice(0, 500)}`);
            // Mất file gốc thì mọi trang còn lại đều hỏng theo: dừng cả job ngay, không ghi lỗi từng trang.
            if (err.code === 'NO_SOURCE') {
              if (!stopReason) fatal = err.message;
              backToPending();
              setStop('failed');
              break;
            }
            if (isFatalProviderError(err)) {
              if (!stopReason) fatal = 'Hệ thống dịch tạm thời gián đoạn. Bạn chỉ trả tiền cho phần đã dịch xong; vui lòng thử lại sau.';
              backToPending();
              setStop('failed');
              break;
            }
            failedCount++;
            failStreak++;
            // Lỗi không có usage thì không tính tiền. Khách chỉ thấy câu báo lỗi đã lọc, log giữ chi tiết.
            chargeUnit(job.id, unit.idx, { inputTokens: 0, outputTokens: 0 }, { error: customerError(err), sections: partialSections });
            // Dừng khi lỗi liên tiếp (thường là lỗi hệ thống lặp lại) hoặc lỗi quá nhiều so với cả tài liệu.
            if (failStreak >= 5 || (failedCount >= 5 && failedCount > job.units_total * 0.3)) {
              if (!stopReason) fatal = 'Quá nhiều trang bị lỗi, đã dừng để tránh tốn credit.';
              setStop('failed');
            }
            continue;
          }
          // Ngoài try/catch trên: lỗi khi ghi kết quả là lỗi hệ thống, không phải "trang lỗi".
          const charged = chargeUnit(job.id, unit.idx, r.usage, { markdown: r.markdown, sections: r.sections });
          if (charged?.cost > maxUnitCost) maxUnitCost = charged.cost;
          failStreak = 0;
        } finally {
          inFlight--;
        }
      }
    }

    // Lane gặp lỗi hệ thống: báo các lane khác dừng, đợi TẤT CẢ kết thúc rồi mới kết thúc job / xoá thư mục tạm.
    const lanes = Array.from({ length: Math.min(UNIT_CONCURRENCY, pending.length || 1) },
      () => lane().catch((e) => { if (!stopReason) stopReason = 'error'; throw e; }));
    const settled = await Promise.allSettled(lanes);
    const bad = settled.find(x => x.status === 'rejected');
    if (bad) throw bad.reason;

    if (stopReason === 'shutdown') {
      // Worker đang dừng: trả job về hàng đợi, lần khởi động sau dịch tiếp, trang xong giữ nguyên.
      getDb().prepare("UPDATE job_units SET status = 'pending', live_text = NULL, live_stage = NULL, live_id = NULL WHERE job_id = ? AND status = 'running'").run(job.id);
      getDb().prepare("UPDATE jobs SET status = 'queued' WHERE id = ? AND status = 'running'").run(job.id);
      log(`job #${job.id} trả về hàng đợi vì worker dừng`);
      return;
    }

    await buildOutputs(getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(job.id));
    // Đếm theo database (không theo biến đếm của lượt chạy này): gồm cả trang lỗi từ lần chạy trước.
    const c = getDb().prepare(
      `SELECT COALESCE(SUM(status = 'failed'), 0) AS failed, COALESCE(SUM(status IN ('pending', 'running')), 0) AS left
       FROM job_units WHERE job_id = ?`
    ).get(job.id);
    if (stopReason === 'cancelled') finishJob(job.id, 'cancelled', 'Đã huỷ. Phần đã dịch vẫn tải được.');
    // Trạng thái "cancelled" để giao diện xử lý như job dừng giữa chừng, nhưng nói rõ lý do cho khách.
    else if (stopReason === 'blocked') finishJob(job.id, 'cancelled', 'Tài khoản đang tạm khoá nên đã dừng dịch. Phần đã dịch vẫn tải được.');
    else if (stopReason === 'out_of_credit') finishJob(job.id, 'out_of_credit', 'Hết credit giữa chừng. Nạp thêm rồi bấm "Dịch tiếp".');
    else if (stopReason === 'failed') finishJob(job.id, 'failed', fatal);
    else if (c.failed > 0 || c.left > 0) {
      // Còn trang lỗi: giữ file gốc (tới hạn result_ttl_hours) để khách bấm "Dịch tiếp" thử lại riêng các trang đó.
      finishJob(job.id, 'failed', c.failed > 0
        ? `${c.failed} phần bị lỗi, không tính tiền phần lỗi. Bấm "Dịch tiếp" để thử lại các phần này.`
        : 'Còn phần chưa dịch. Bấm "Dịch tiếp" để dịch nốt.');
    } else {
      finishJob(job.id, 'done', null);
      // Dịch xong: xoá file gốc ngay. Lỗi xoá không làm job thành "lỗi"; sweep sẽ thử lại.
      try { retention.deleteSource(job.id); } catch (e) { log(`job #${job.id} chưa xoá được file gốc: ${e.message}`); }
    }
  } catch (err) {
    log(`job #${job.id} lỗi hệ thống:`, err);
    // Database bận/lỗi tạm thời: thử lại vài lần. Không ghi được thì job kẹt "running" và chặn mọi job
    // khác của tài khoản này (claimJob) tới lần khởi động worker sau.
    for (let attempt = 1; ; attempt++) {
      try {
        tx((d) => {
          d.prepare("UPDATE job_units SET status = 'pending', live_text = NULL, live_stage = NULL WHERE job_id = ? AND status = 'running'").run(job.id);
          d.prepare(`UPDATE jobs SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?`)
            .run('Lỗi hệ thống khi xử lý tài liệu.', job.id);
        });
        break;
      } catch (e) {
        log(`job #${job.id} không ghi được trạng thái lỗi (lần ${attempt}):`, e.message);
        if (attempt >= 5) {
          // Hết cách: dừng worker để Docker khởi động lại, bước khởi động sẽ đưa job về hàng đợi.
          log('dừng worker để khôi phục trạng thái job');
          stopping = true;
          fatalExit = true;
          break;
        }
        await sleep(2000 * attempt);
      }
    }
  } finally {
    clearInterval(watch);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    log(`job #${job.id} kết thúc`);
  }
}

// async: lỗi khi nạp module cũng thành Promise bị từ chối, .finally() vẫn trả lượt.
async function runVideo(job) {
  try {
    return await require('./video').runVideoJob(job, { isStopping: () => stopping, log });
  } catch (e) {
    if (!e?.finishFailed) throw e;
    // Như runJob: không ghi được trạng thái thì khởi động lại worker để job quay về hàng đợi.
    log(`job #${job.id} không ghi được trạng thái, dừng worker để khôi phục:`, e.message);
    stopping = true;
    fatalExit = true;
  }
}

/**
 * Nhận một job queued, theo lúc vào hàng (queued_at: tạo mới hoặc bấm Dịch tiếp). Hệ thống chỉ chạy MỘT tiến trình worker (lúc khởi động worker đưa mọi job
 * "running" về hàng đợi, nên hai worker sẽ giành job của nhau).
 * Mỗi tài khoản chỉ chạy một job một lúc: công bằng giữa các khách, và số trang đang tiêu token
 * của một tài khoản không vượt số lane của một job (giới hạn mức âm khi hết credit).
 */
function claimJob() {
  return tx((d) => {
    const job = d.prepare(
      `SELECT * FROM jobs j WHERE j.status = 'queued'
         AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.user_id = j.user_id AND r.status = 'running')
         AND (j.kind <> 'video' OR ? > (SELECT COUNT(*) FROM jobs v WHERE v.kind = 'video' AND v.status = 'running'))
       ORDER BY COALESCE(j.queued_at, j.created_at), j.id LIMIT 1`
    ).get(MAX_RUNNING_VIDEOS);
    if (!job) return null;
    d.prepare("UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, datetime('now')) WHERE id = ? AND status = 'queued'").run(job.id);
    return { ...job, status: 'running' };
  });
}

/** Xoá thư mục tạm job*-* do lần chạy trước để lại (worker bị kill giữa trang: finally không chạy). */
function cleanupTmp() {
  const os = require('os');
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (/^job\d+-/.test(name)) fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    }
  } catch (e) { log('dọn thư mục tạm lỗi:', e.message); }
}

async function main() {
  // Dọn tài liệu quá hạn trên máy chủ: lúc khởi động và mỗi 10 phút. Chạy cả khi thiếu cấu hình AI:
  // cam kết xoá tài liệu không được phụ thuộc vào việc dịch có chạy hay không.
  const sweep = () => { try { const n = retention.sweep(); if (n) log(`đã xoá nội dung ${n} job quá hạn`); } catch (e) { log('dọn dẹp lỗi:', e.message); } };
  // Worker chết giữa chừng: job đang chạy quay về hàng đợi, trang đã xong giữ nguyên. Làm cả khi thiếu khoá AI:
  // job kẹt "running" bị sweep bỏ qua, và ảnh trang render dở trong thư mục tạm phải được dọn.
  getDb().prepare("UPDATE jobs SET status = 'queued' WHERE status = 'running'").run();
  getDb().prepare("UPDATE job_units SET status = 'pending', live_text = NULL, live_stage = NULL WHERE status = 'running'").run();
  cleanupTmp();
  if (!BASE_URL || !API_KEY) {
    console.error('Thiếu AI_BASE_URL hoặc AI_API_KEY trong .env: worker chỉ dọn tài liệu quá hạn, không dịch.');
    sweep();
    setInterval(sweep, 10 * 60 * 1000);
    return;
  }
  log(`worker sẵn sàng — ${BASE_URL}, ${JOB_CONCURRENCY} job × ${UNIT_CONCURRENCY} phần song song`);

  let running = 0;
  sweep();
  setInterval(sweep, 10 * 60 * 1000).unref();
  const exit = () => process.exit(fatalExit ? 1 : 0);
  const stop = () => { stopping = true; log('đang dừng worker...'); if (running === 0) exit(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  let claimFails = 0;
  for (;;) {
    if (stopping) { if (running === 0) exit(); }
    else {
      try {
        while (running < JOB_CONCURRENCY) {
          const job = claimJob();
          if (!job) break;
          running++;
          // Lồng tiếng video có quy trình riêng (worker/video.js); tài liệu giữ nguyên runJob.
          (job.kind === 'video' ? runVideo(job) : runJob(job))
            // video: lỗi tiến trình con có thể mang lệnh/URL/stderr của khách, chỉ ghi loại lỗi
            .catch((e) => log(`job #${job.id} lỗi ngoài dự kiến:`, job.kind === 'video' ? `${e?.name || 'Error'} ${e?.code || ''}`.trim() : e))
            .finally(() => { running--; });
        }
        claimFails = 0;
      } catch (e) {
        // Database bận quá busy_timeout / lỗi I/O tạm thời: không để lỗi này làm sập worker giữa lúc
        // các job khác đang gọi AI. Lùi dần rồi thử lại; lỗi kéo dài thì dừng có kiểm soát.
        claimFails++;
        log(`nhận job lỗi (lần ${claimFails}):`, e.message);
        if (claimFails >= 30) { log('database lỗi kéo dài, dừng worker'); fatalExit = true; stopping = true; }
        await sleep(Math.min(30_000, 1000 * claimFails));
      }
    }
    await new Promise(r => setTimeout(r, POLL_MS));
  }
}

if (require.main === module) main();

module.exports = { extractPromptFor, runJob, buildOutputs, claimJob, ProxyProvider, shrinkImage, liveWriter, translateUnit, translateOptsFor };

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
const { execFile } = require('child_process');
const { promisify } = require('util');

const { getDb, tx, jobDir } = require('../server/db');
const retention = require('../server/retention');
const { chargeUnit } = require('../server/billing');

const LIB = path.join(__dirname, '..', '..', 'lib');
const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
const { DEFAULT_EXTRACT_PROMPT } = require(path.join(LIB, 'ai-translate-engine'));
const PROMPT_TEMPLATES = require(path.join(LIB, 'prompt-templates'));
const DocxGenerator = require(path.join(LIB, 'docx-generator'));
const { withMathRule } = require(path.join(LIB, 'providers', 'translate-utils'));
const { buildMarkdown } = require('../server/markdown-export');

const execFileP = promisify(execFile);

const BASE_URL = process.env.AI_BASE_URL;
const API_KEY = process.env.AI_API_KEY;
const JOB_CONCURRENCY = Number(process.env.WORKER_JOB_CONCURRENCY) || 2;
const UNIT_CONCURRENCY = Number(process.env.WORKER_UNIT_CONCURRENCY) || 3;
const REASONING_EFFORT = process.env.AI_REASONING_EFFORT || 'low';
const RENDER_DPI = Number(process.env.PDF_RENDER_DPI) || 150;
const POLL_MS = 2000;

/**
 * Model Gemini 3/4 luôn suy nghĩ và token suy nghĩ tính vào token ra — tức
 * là vào tiền của khách. Dịch không cần suy luận sâu nên hạ xuống "low".
 * Proxy bỏ qua tham số này với model không hỗ trợ (nó tự đổi sang mức gần nhất).
 */
class ProxyProvider extends OpenAICompatibleProvider {
  _buildBaseChatBody(messages) {
    const body = super._buildBaseChatBody(messages);
    if (REASONING_EFFORT && REASONING_EFFORT !== 'none') body.reasoning_effort = REASONING_EFFORT;
    return body;
  }
}

function log(...args) {
  console.log(new Date().toISOString(), ...args);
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
  return {
    inputTokens: (a.inputTokens || 0) + (b.inputTokens || 0),
    outputTokens: (a.outputTokens || 0) + (b.outputTokens || 0),
  };
}

function usageOf(stats, promptChars, outText, images) {
  if (stats && (stats.inputTokens || stats.outputTokens)) return stats;
  return fallbackUsage(promptChars, (outText || '').length, images);
}

async function renderPdfPage(pdfPath, pageNum, outDir) {
  const prefix = path.join(outDir, `p${pageNum}`);
  await execFileP('pdftoppm', [
    '-f', String(pageNum), '-l', String(pageNum), '-r', String(RENDER_DPI),
    '-jpeg', '-jpegopt', 'quality=85', '-scale-to', '2000', '-singlefile', pdfPath, prefix,
  ], { timeout: 120_000 });
  const file = `${prefix}.jpg`;
  const buf = fs.readFileSync(file);
  fs.rmSync(file, { force: true });
  return buf;
}

function extractPromptFor(templateId) {
  const t = PROMPT_TEMPLATES.find(x => x.id === templateId);
  return withMathRule((t && t.prompt) || DEFAULT_EXTRACT_PROMPT);
}

/** Dịch một đơn vị. Trả { markdown, sections, usage } hoặc ném lỗi. */
/**
 * Ghi phần chữ AI đang trả về vào job_units.live_text để trang web hiện dần từng câu.
 * Gộp ghi tối đa ~2,5 lần/giây cho nhẹ database; stage: 'extract' (đọc trang) | 'translate'.
 */
function liveWriter(jobId, idx, stage) {
  // status = 'running': lượt ghi trễ (hẹn giờ) sau khi trang đã xong thì bỏ qua.
  const stmt = getDb().prepare("UPDATE job_units SET live_text = ?, live_stage = ? WHERE job_id = ? AND idx = ? AND status = 'running'");
  let text = '';
  let last = 0;
  let timer = null;
  const flush = () => { timer = null; last = Date.now(); stmt.run(text, stage, jobId, idx); };
  flush();
  return (chunk) => {
    text += chunk;
    if (timer) return;
    const wait = Math.max(0, 400 - (Date.now() - last));
    timer = setTimeout(flush, wait);
  };
}

function clearLive(jobId, idx) {
  getDb().prepare('UPDATE job_units SET live_text = NULL, live_stage = NULL WHERE job_id = ? AND idx = ?').run(jobId, idx);
}

async function translateUnit(job, unit, provider, srcFile, tmpDir) {
  const bilingual = job.mode !== 'clean';
  let usage = { inputTokens: 0, outputTokens: 0 };
  let sourceMd = unit.source_text;

  if (job.kind === 'pdf' || job.kind === 'image') {
    const img = job.kind === 'pdf'
      ? await renderPdfPage(srcFile, unit.idx + 1, tmpDir)
      : fs.readFileSync(srcFile);
    const prompt = extractPromptFor(job.template_id);
    const r = await provider.processImageStream(img, prompt, liveWriter(job.id, unit.idx, 'extract'));
    usage = addUsage(usage, usageOf(r.usageStats, prompt.length, r.text, 1));
    sourceMd = r.text;
    // Lưu bản trích xuất ngay để lỡ bước dịch lỗi thì không phải đọc ảnh lại.
    getDb().prepare('UPDATE job_units SET source_text = ? WHERE job_id = ? AND idx = ?').run(sourceMd, job.id, unit.idx);
  }

  if (!sourceMd || /^\s*\[Trang trắng\]\s*$/.test(sourceMd)) {
    return { markdown: sourceMd || '', sections: null, usage };
  }

  const r = await provider.translateTextStream(sourceMd, job.target_lang, job.source_lang, bilingual, liveWriter(job.id, unit.idx, 'translate'));
  usage = addUsage(usage, usageOf(r.usageStats, sourceMd.length + 900, r.text, 0));
  return { markdown: r.text, sections: r.bilingualSections || null, usage };
}

/** Lỗi do khoá API của CHỦ SITE (hết tiền, sai khoá...) — dừng cả job, không phải lỗi của trang. */
function isFatalProviderError(err) {
  return /invalid_api_key|key_revoked|key_expired|key_disabled|budget_exhausted|model_not_allowed|model_not_priced|monthly_quota|daily_quota|key_locked/.test(err.message || '');
}

function jobState(jobId) {
  return getDb().prepare(
    'SELECT j.status, j.cancel_requested, u.balance_micro, u.is_blocked FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.id = ?'
  ).get(jobId);
}

async function buildOutputs(job) {
  const units = getDb().prepare('SELECT * FROM job_units WHERE job_id = ? ORDER BY idx').all(job.id);
  const dir = jobDir(job.id);
  fs.mkdirSync(dir, { recursive: true });

  const pageResults = units.map(u => ({
    page: u.idx + 1,
    markdown: u.markdown || '',
    bilingualSections: u.sections_json ? JSON.parse(u.sections_json) : undefined,
    skipped: u.status === 'pending' || u.status === 'running',
    error: u.status === 'failed' ? (u.error || 'lỗi') : null,
  }));

  const settings = {
    translateMode: job.mode,
    translateLanguage: job.target_lang,
    outputFont: 'Times New Roman',
    outputFontSize: 12,
    pageSize: 'A4',
  };
  await new DocxGenerator(settings).generate(pageResults, path.join(dir, 'ban-dich.docx'));

  const md = buildMarkdown(units, job);
  fs.writeFileSync(path.join(dir, 'ban-dich.md'), md);
}

function finishJob(jobId, status, error = null) {
  getDb().prepare(
    `UPDATE jobs SET status = ?, error = ?, finished_at = datetime('now') WHERE id = ?`
  ).run(status, error, jobId);
}

async function runJob(job) {
  log(`job #${job.id} bắt đầu: ${job.kind} ${job.units_total} phần, model ${job.model_id}`);
  const provider = new ProxyProvider(BASE_URL, API_KEY, job.model_id, {});
  const dir = jobDir(job.id);
  const srcFile = fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => path.basename(f).startsWith('source'));
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), `job${job.id}-`));

  let stopReason = null;
  let fatal = null;
  let failedCount = 0;

  const pending = getDb().prepare(
    "SELECT * FROM job_units WHERE job_id = ? AND status IN ('pending', 'running') ORDER BY idx"
  ).all(job.id);

  let cursor = 0;
  async function lane() {
    while (!stopReason && cursor < pending.length) {
      const st = jobState(job.id);
      if (st.cancel_requested) { stopReason = 'cancelled'; break; }
      if (st.is_blocked) { stopReason = 'cancelled'; break; }
      if (st.balance_micro <= 0) { stopReason = 'out_of_credit'; break; }

      const unit = pending[cursor++];
      getDb().prepare("UPDATE job_units SET status = 'running' WHERE job_id = ? AND idx = ?").run(job.id, unit.idx);
      try {
        const r = await translateUnit(job, unit, provider, srcFile, tmpDir);
        chargeUnit(job.id, unit.idx, r.usage, { markdown: r.markdown, sections: r.sections });
        clearLive(job.id, unit.idx);
      } catch (err) {
        clearLive(job.id, unit.idx);
        const msg = String(err.message || err).slice(0, 500);
        log(`job #${job.id} phần ${unit.idx + 1} lỗi: ${msg}`);
        if (isFatalProviderError(err)) {
          fatal = 'Hệ thống dịch tạm thời gián đoạn. Bạn chỉ trả tiền cho phần đã dịch xong; vui lòng thử lại sau.';
          getDb().prepare("UPDATE job_units SET status = 'pending' WHERE job_id = ? AND idx = ?").run(job.id, unit.idx);
          stopReason = 'failed';
          break;
        }
        failedCount++;
        // Lỗi không có usage thì không tính tiền.
        chargeUnit(job.id, unit.idx, { inputTokens: 0, outputTokens: 0 }, { error: msg });
        if (failedCount >= 5 && failedCount > job.units_total * 0.3) {
          fatal = 'Quá nhiều trang bị lỗi, đã dừng để tránh tốn credit.';
          stopReason = 'failed';
        }
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(UNIT_CONCURRENCY, pending.length || 1) }, lane));
    await buildOutputs(getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(job.id));
    if (stopReason === 'cancelled') finishJob(job.id, 'cancelled', 'Đã huỷ. Phần đã dịch vẫn tải được.');
    else if (stopReason === 'out_of_credit') finishJob(job.id, 'out_of_credit', 'Hết credit giữa chừng. Nạp thêm rồi bấm "Dịch tiếp".');
    else if (stopReason === 'failed') finishJob(job.id, 'failed', fatal);
    else {
      finishJob(job.id, 'done', failedCount ? `${failedCount} phần bị lỗi, không tính tiền phần lỗi.` : null);
      retention.deleteSource(job.id); // dịch xong: xoá file gốc ngay
    }
  } catch (err) {
    log(`job #${job.id} lỗi hệ thống:`, err);
    finishJob(job.id, 'failed', 'Lỗi hệ thống khi xử lý tài liệu.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    log(`job #${job.id} kết thúc`);
  }
}

/** Nhận một job queued — UPDATE có điều kiện nên hai worker không nhận trùng. */
function claimJob() {
  return tx((d) => {
    const job = d.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1").get();
    if (!job) return null;
    d.prepare("UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, datetime('now')) WHERE id = ? AND status = 'queued'").run(job.id);
    return { ...job, status: 'running' };
  });
}

async function main() {
  if (!BASE_URL || !API_KEY) {
    console.error('Thiếu AI_BASE_URL hoặc AI_API_KEY trong .env');
    process.exit(1);
  }
  // Worker chết giữa chừng: job đang chạy quay về hàng đợi, trang đã xong giữ nguyên.
  getDb().prepare("UPDATE jobs SET status = 'queued' WHERE status = 'running'").run();
  getDb().prepare("UPDATE job_units SET status = 'pending', live_text = NULL, live_stage = NULL WHERE status = 'running'").run();
  log(`worker sẵn sàng — ${BASE_URL}, ${JOB_CONCURRENCY} job × ${UNIT_CONCURRENCY} phần song song`);

  let running = 0;
  let stopping = false;
  // Dọn tài liệu quá hạn trên máy chủ: lúc khởi động và mỗi 10 phút.
  const sweep = () => { try { const n = retention.sweep(); if (n) log(`đã xoá nội dung ${n} job quá hạn`); } catch (e) { log('dọn dẹp lỗi:', e.message); } };
  sweep();
  setInterval(sweep, 10 * 60 * 1000).unref();
  const stop = () => { stopping = true; log('đang dừng worker...'); if (running === 0) process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  for (;;) {
    if (stopping) { if (running === 0) process.exit(0); }
    else while (running < JOB_CONCURRENCY) {
      const job = claimJob();
      if (!job) break;
      running++;
      runJob(job).finally(() => { running--; });
    }
    await new Promise(r => setTimeout(r, POLL_MS));
  }
}

if (require.main === module) main();

module.exports = { runJob, buildOutputs, claimJob, ProxyProvider };

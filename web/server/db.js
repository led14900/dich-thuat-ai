/**
 * db.js — SQLite dùng chung cho web (Next.js) và worker.
 *
 * Dùng node:sqlite có sẵn trong Node 22 nên không phải build module native.
 * Một VPS chạy một web + một worker là vừa sức SQLite ở chế độ WAL; khi cần
 * nhiều máy thì chuyển sang Postgres, các câu SQL ở đây đều là SQL chuẩn.
 *
 * Tiền lưu bằng micro-USD (số nguyên): 1 credit = 1 USD = 1.000.000 micro.
 * Không dùng số thực để cộng trừ tiền, tránh sai lệch làm tròn tích luỹ.
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const MICRO = 1_000_000;

// process.cwd() chứ không phải __dirname: Next.js bundle file này nên __dirname không đáng tin.
// Cả web (next start) lẫn worker (npm run worker) đều chạy với cwd = thư mục web/.
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT,
  image         TEXT,
  balance_micro INTEGER NOT NULL DEFAULT 0,
  is_blocked    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

-- Sổ cái: mọi thay đổi số dư đều có một dòng ở đây.
-- kind: signup_bonus | admin_adjust | topup | charge | cabin | refund
-- Tiền dịch tài liệu = SUM(jobs.cost_micro) với kind != 'video' (video: kind = 'video'); tiền Cabin sau hoàn = SUM(cabin_sessions.charged_micro).
CREATE TABLE IF NOT EXISTS ledger (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER NOT NULL REFERENCES users(id),
  kind                TEXT NOT NULL,
  amount_micro        INTEGER NOT NULL,
  balance_after_micro INTEGER NOT NULL,
  job_id              INTEGER,
  note                TEXT,
  ref                 TEXT UNIQUE,
  created_by          TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id DESC);
-- Tổng tiền đã tiêu theo user / theo job (trang Credit, Quản trị → Người dùng).
CREATE INDEX IF NOT EXISTS ledger_user_kind ON ledger(user_id, kind, job_id);
CREATE INDEX IF NOT EXISTS ledger_kind ON ledger(kind);

-- Đơn giá do admin nhập, USD / 1 triệu token.
CREATE TABLE IF NOT EXISTS models (
  id                TEXT PRIMARY KEY,
  label             TEXT NOT NULL,
  description       TEXT,
  input_price_per_m  REAL NOT NULL DEFAULT 0,
  output_price_per_m REAL NOT NULL DEFAULT 0,
  vision            INTEGER NOT NULL DEFAULT 1,
  enabled           INTEGER NOT NULL DEFAULT 0,
  sort_order        INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- status: queued | running | done | failed | cancelled | out_of_credit
-- kind: pdf | image | docx | text | video
CREATE TABLE IF NOT EXISTS jobs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id),
  kind             TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'queued',
  file_name        TEXT,
  model_id         TEXT NOT NULL,
  target_lang      TEXT NOT NULL,
  source_lang      TEXT NOT NULL DEFAULT 'auto',
  mode             TEXT NOT NULL DEFAULT 'bilingual',
  template_id      TEXT NOT NULL DEFAULT 'default',
  input_price_per_m  REAL NOT NULL,
  output_price_per_m REAL NOT NULL,
  units_total      INTEGER NOT NULL DEFAULT 0,
  units_done       INTEGER NOT NULL DEFAULT 0,   -- phần dịch XONG, không gồm phần lỗi
  units_failed     INTEGER NOT NULL DEFAULT 0,
  input_tokens     INTEGER NOT NULL DEFAULT 0,
  output_tokens    INTEGER NOT NULL DEFAULT 0,
  cost_micro       INTEGER NOT NULL DEFAULT 0,
  estimate_micro   INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  queued_at        TEXT,   -- lúc vào hàng đợi (tạo mới hoặc Dịch tiếp): worker nhận việc theo mốc này
  started_at       TEXT,
  finished_at      TEXT
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, id DESC);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, id);

-- Giao dịch ngân hàng nhận qua webhook SePay. sepay_id UNIQUE: webhook gửi lặp không cộng trùng.
-- status: matched (đã cộng credit) | unmatched (không tìm ra mã nạp, chờ admin gán) | ignored
CREATE TABLE IF NOT EXISTS payments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  sepay_id      TEXT NOT NULL UNIQUE,
  gateway       TEXT,
  account_number TEXT,
  amount_vnd    INTEGER NOT NULL,
  content       TEXT,
  reference     TEXT,
  user_id       INTEGER REFERENCES users(id),
  credit_micro  INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL,
  note          TEXT,
  raw_json      TEXT,
  transaction_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS payments_status ON payments(status, id DESC);

-- Kết quả từng đơn vị (trang PDF / đoạn văn bản), để xem trước và dựng file.
CREATE TABLE IF NOT EXISTS job_units (
  job_id         INTEGER NOT NULL REFERENCES jobs(id),
  idx            INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',
  source_text    TEXT,
  markdown       TEXT,
  sections_json  TEXT,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  cost_micro     INTEGER NOT NULL DEFAULT 0,
  error          TEXT,
  PRIMARY KEY (job_id, idx)
);
`;

const DEFAULT_SETTINGS = {
  signup_bonus_micro: String(Math.round(5 * MICRO)),
  // Giá nạp khuyến mại: 1 credit (= 1 USD dùng dịch) = 1.500đ → 100 credit = 150.000đ.
  vnd_per_credit: '1500',
  // Giá USD thị trường, chỉ để quyết định banner khuyến mại có hiện không.
  market_vnd_per_usd: '26000',
  max_upload_mb: '50',
  max_pdf_pages: '500',
  topup_min_vnd: '20000',
  // Giờ máy chủ giữ bản dịch chờ trình duyệt tải về (và giữ file gốc của job dừng giữa chừng).
  result_ttl_hours: '24',
  cabin_enabled: '1',
  cabin_model: 'google/gemini-live-1',
  cabin_markup: '1',
  cabin_max_minutes: '60',
  cabin_max_sessions: '3',
  cabin_max_sessions_per_user: '1',
  cabin_idle_seconds: '120',
  // Âm thanh tab: 'subtitle' = chép lời rồi dịch từng đoạn bằng model chữ (phụ đề hiện ngay);
  // 'voice' = model hội thoại đọc bản dịch như micro.
  cabin_tab_pipeline: 'subtitle',
  cabin_transcribe_model: 'google/gemini-transcribe-live-1',
  cabin_text_model: 'google/gemini-3.5-flash-lite',
  // Lồng tiếng video (docs/video/THIET-KE.md). Giá USD / 1 triệu token; âm thanh tính 25 token mỗi giây.
  video_max_minutes: '120',
  video_max_upload_mb: '500',
  video_part_seconds: '300',
  // Kết quả video (phụ đề, file từng phần) chờ trình duyệt lưu tối đa bao lâu; trình duyệt lưu xong là xoá ngay.
  video_result_ttl_hours: '2',
  // 1 = cho khách chọn "Tách nhạc nền" (cần Demucs trong image, xem Dockerfile); 0 = ẩn.
  video_separation: '1',
  video_vieneu: '1',
  video_vieneu_respell: '1',
  video_vieneu_clone: '1',
  video_text_model: 'google/gemini-3.5-flash-lite',
  video_transcribe_model: 'google/gemini-transcribe-1',
  video_tts_model: 'google/gemini-3.8-flash-tts',
  video_audio_tokens_per_sec: '25',
  video_transcribe_input_price_per_m: '2.5',
  video_transcribe_output_price_per_m: '15',
  video_tts_input_price_per_m: '0.5',
  video_tts_output_price_per_m: '10',
  video_markup: '1',
};

// Bảng giá model chat của ProxyAI (proxyai.mailpilot.vn/#bang-gia, lấy ngày 16/12/2026),
// USD / 1 triệu token vào / ra. Dạng: [id, nhãn, mô tả, giá vào, giá ra, bật, thứ tự].
// Tắt sẵn: gemini-4-argon (Google chuyển sang Carbon từ 15/12) và 2 model deep research
// (chậm, làm nghiên cứu chứ không dịch).
const MODEL_CATALOG_VERSION = 1;
const MODEL_CATALOG = [
  ['google/gemini-3.8-flash', 'Gemini 3.8 Flash', 'Nhanh, rẻ, hợp tài liệu thường ngày', 0.75, 3.75, 1, 10],
  ['google/gemini-3.6-flash', 'Gemini 3.6 Flash', 'Nhanh, rẻ', 0.75, 3.75, 1, 15],
  ['google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite', 'Nhanh nhất', 0.3, 2.5, 1, 20],
  ['google/gemini-3.1-flash-lite', 'Gemini 3.1 Flash Lite', 'Rẻ nhất', 0.25, 1.5, 1, 25],
  ['google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'Chất lượng cao, tốc độ tốt', 1.5, 7.5, 1, 30],
  ['google/gemini-4-carbon', 'Gemini 4 Carbon', 'Suy luận tốt nhất, hợp tài liệu khó', 2, 10, 1, 40],
  ['google/gemini-4-neon', 'Gemini 4 Neon', 'Suy luận mạnh, nhanh', 3, 15, 1, 45],
  ['google/gemini-3.1-pro-preview', 'Gemini 3.1 Pro (preview)', 'Bản Pro thế hệ trước', 2, 12, 1, 50],
  ['codex/gpt-6-luna', 'GPT-6 Luna', 'GPT giá rẻ', 0.1, 0.5, 1, 60],
  ['codex/gpt-6.1-terra', 'GPT-6.1 Terra', 'GPT tầm trung', 1, 5, 1, 65],
  ['codex/gpt-6.2-sol', 'GPT-6.2 Sol', 'GPT cân bằng', 2, 10, 1, 70],
  ['codex/gpt-6.3-astra', 'GPT-6.3 Astra', 'GPT mới nhất, mạnh nhất', 8, 40, 1, 75],
  ['google/gemini-4-argon', 'Gemini 4 Argon', 'Google đã chuyển sang Carbon từ 15/12', 2, 10, 0, 90],
  ['google/deep-research-preview-04-2026', 'Deep Research (preview)', 'Chậm, làm nghiên cứu, không hợp để dịch', 2, 12, 0, 95],
  ['google/deep-research-max-preview-04-2026', 'Deep Research Max (preview)', 'Chậm nhất, làm nghiên cứu, không hợp để dịch', 2, 12, 0, 96],
];

/**
 * Nạp bảng giá một lần cho mỗi phiên bản MODEL_CATALOG_VERSION. Chỉ ghi vào model
 * admin chưa đụng tới (giá 0 và đang tắt); model admin đã nhập giá hay đã xoá thì giữ nguyên.
 */
function applyModelCatalog(db) {
  const upsert = db.prepare(
    `INSERT INTO models(id, label, description, input_price_per_m, output_price_per_m, vision, enabled, sort_order)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, description = excluded.description,
       input_price_per_m = excluded.input_price_per_m, output_price_per_m = excluded.output_price_per_m,
       enabled = excluded.enabled, sort_order = excluded.sort_order
     WHERE models.input_price_per_m = 0 AND models.output_price_per_m = 0 AND models.enabled = 0`
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    // Đọc phiên bản SAU khi giữ khoá ghi: web và worker cùng khởi động thì chỉ một bên nạp bảng giá.
    const row = db.prepare("SELECT value FROM settings WHERE key = 'model_catalog_version'").get();
    if (Number(row?.value || 0) >= MODEL_CATALOG_VERSION) { db.exec('COMMIT'); return; }
    // Model admin đã chủ động xoá (billing.deleteModel ghi lại) thì không tạo lại khi nâng phiên bản bảng giá.
    let deleted = [];
    try { deleted = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'models_deleted'").get()?.value || '[]'); } catch { deleted = []; }
    for (const m of MODEL_CATALOG) if (!deleted.includes(m[0])) upsert.run(...m);
    // Bản đầu gợi ý nhầm tên "codex/gpt-6-sol" (không có trên ProxyAI): xoá nếu chưa ai dùng.
    db.prepare(`DELETE FROM models WHERE id = 'codex/gpt-6-sol' AND enabled = 0 AND input_price_per_m = 0
                AND NOT EXISTS (SELECT 1 FROM jobs WHERE model_id = 'codex/gpt-6-sol')`).run();
    db.prepare("INSERT INTO settings(key, value) VALUES ('model_catalog_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(MODEL_CATALOG_VERSION));
    db.exec('COMMIT');
  } catch (e) {
    safeRollback(db);
    throw e;
  }
}

/** ROLLBACK không được che lỗi gốc (VD SQLite đã tự rollback, "no transaction is active"). */
function safeRollback(d) {
  try { d.exec('ROLLBACK'); } catch { /* giữ lỗi gốc */ }
}

/** Nâng cấp database cũ, mỗi bước chạy một lần. */
function migrate(db) {
  // Bản dịch hiện dần: worker ghi phần AI đang trả về vào đây, xong trang thì xoá.
  const unitCols = db.prepare('PRAGMA table_info(job_units)').all().map(c => c.name);
  if (!unitCols.includes('live_text')) db.exec('ALTER TABLE job_units ADD COLUMN live_text TEXT');
  if (!unitCols.includes('live_stage')) db.exec('ALTER TABLE job_units ADD COLUMN live_stage TEXT');
  // Usage của bước đọc ảnh, lưu cùng source_text: bước dịch lỗi rồi Dịch tiếp thì vẫn tính đúng một lần.
  if (!unitCols.includes('extract_usage')) db.exec('ALTER TABLE job_units ADD COLUMN extract_usage TEXT');
  // Không lưu tài liệu lâu trên máy chủ (xem server/retention.js).
  const jobCols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!jobCols.includes('source_deleted_at')) db.exec('ALTER TABLE jobs ADD COLUMN source_deleted_at TEXT');
  if (!jobCols.includes('content_purged_at')) db.exec('ALTER TABLE jobs ADD COLUMN content_purged_at TEXT');
  // Người dùng bấm Xoá trong "Tài liệu gần đây": ẩn khỏi danh sách của họ, admin và lịch sử credit vẫn thấy.
  if (!jobCols.includes('hidden_at')) db.exec('ALTER TABLE jobs ADD COLUMN hidden_at TEXT');
  // Index một phần cho retention.sweep (chạy 10 phút/lần): chỉ chứa job còn phải dọn, không quét lại job cũ đã dọn.
  db.exec("CREATE INDEX IF NOT EXISTS jobs_need_source_del ON jobs(id) WHERE status = 'done' AND source_deleted_at IS NULL");
  db.exec('CREATE INDEX IF NOT EXISTS jobs_need_purge ON jobs(id) WHERE content_purged_at IS NULL');
  // Mã yêu cầu do form dịch tạo cho mỗi lần gửi: mất phản hồi rồi gửi lại cùng mã thì trả job đã tạo, không tạo job thứ hai.
  if (!jobCols.includes('request_id')) db.exec('ALTER TABLE jobs ADD COLUMN request_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS jobs_user_request ON jobs(user_id, request_id) WHERE request_id IS NOT NULL');
  // Xếp hàng theo lúc vào hàng, không theo số job: bấm Dịch tiếp một job cũ thì xếp sau việc đã chờ trước đó.
  if (!jobCols.includes('queued_at')) {
    db.exec('ALTER TABLE jobs ADD COLUMN queued_at TEXT');
    db.exec('UPDATE jobs SET queued_at = created_at');
  }
  // Tách phần xong và phần lỗi. Trước đây units_done của tài liệu đếm cả phần lỗi (video thì không): tính lại từ từng phần.
  if (!jobCols.includes('units_failed')) {
    db.exec('ALTER TABLE jobs ADD COLUMN units_failed INTEGER NOT NULL DEFAULT 0');
    db.exec(`UPDATE jobs SET
        units_failed = (SELECT COUNT(*) FROM job_units u WHERE u.job_id = jobs.id AND u.status = 'failed'),
        units_done = (SELECT COUNT(*) FROM job_units u WHERE u.job_id = jobs.id AND u.status = 'done')
      WHERE kind != 'video'`);
  }
  // Lựa chọn của khách khi dịch: bỏ đầu trang, chân trang lặp lại; bảng thuật ngữ (JSON [[gốc, dịch], …]).
  if (!jobCols.includes('skip_furniture')) db.exec('ALTER TABLE jobs ADD COLUMN skip_furniture INTEGER NOT NULL DEFAULT 0');
  if (!jobCols.includes('glossary_json')) db.exec('ALTER TABLE jobs ADD COLUMN glossary_json TEXT');
  // Mã lượt ghi phần hiện dần: trang job chỉ tải phần chữ mới khi vẫn cùng lượt (xem api/jobs/[id]/live).
  if (!unitCols.includes('live_id')) db.exec('ALTER TABLE job_units ADD COLUMN live_id TEXT');

  // Tỷ giá lúc nhận tiền: admin gán giao dịch chưa khớp sau nhiều ngày vẫn cộng theo tỷ giá ngày chuyển khoản.
  const payCols = db.prepare('PRAGMA table_info(payments)').all().map(c => c.name);
  if (!payCols.includes('vnd_per_credit')) db.exec('ALTER TABLE payments ADD COLUMN vnd_per_credit REAL');
  // Mỗi lần khách tạo mã QR: chốt tỷ giá đã báo cho khách. ledger_mark = id sổ cái lớn nhất lúc tạo,
  // để trang nạp chỉ coi khoản nạp SAU thời điểm đó là mới.
  db.exec(`CREATE TABLE IF NOT EXISTS topup_requests (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id),
    amount_vnd     INTEGER NOT NULL,
    vnd_per_credit REAL NOT NULL,
    ledger_mark    INTEGER NOT NULL DEFAULT 0,
    payment_id     INTEGER REFERENCES payments(id),
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    paid_at        TEXT
  )`);
  // Mã ngắn riêng của từng mã QR, nằm sau mã khách trong nội dung chuyển khoản (server/payments.js).
  const reqCols = db.prepare('PRAGMA table_info(topup_requests)').all().map(c => c.name);
  if (!reqCols.includes('code')) db.exec('ALTER TABLE topup_requests ADD COLUMN code TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS topup_requests_code ON topup_requests(user_id, code) WHERE code IS NOT NULL');
  db.exec('CREATE INDEX IF NOT EXISTS topup_requests_open ON topup_requests(user_id, amount_vnd, id DESC) WHERE payment_id IS NULL');

  // Cabin chỉ lưu thông tin phiên và tiền, không ghi âm, chữ hay token nối lại.
  db.exec(`CREATE TABLE IF NOT EXISTS cabin_sessions (
    id                    TEXT PRIMARY KEY,
    user_id               INTEGER NOT NULL REFERENCES users(id),
    mode                  TEXT NOT NULL,
    source                TEXT NOT NULL,
    model                 TEXT NOT NULL,
    target_lang           TEXT NOT NULL,
    started_at            TEXT NOT NULL DEFAULT (datetime('now')),
    ended_at              TEXT,
    seconds               INTEGER NOT NULL DEFAULT 0,
    charged_micro         INTEGER NOT NULL DEFAULT 0,
    credit_micro_per_min  INTEGER NOT NULL,
    end_reason            TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS cabin_sessions_user ON cabin_sessions(user_id, started_at DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS cabin_sessions_recent ON cabin_sessions(started_at DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS cabin_sessions_open ON cabin_sessions(id) WHERE ended_at IS NULL');

  // Mô tả model bản đầu có gạch ngang dài: đổi sang câu thường, chỉ khi admin chưa sửa mô tả.
  const fixDesc = db.prepare('UPDATE models SET description = ? WHERE description = ?');
  for (const [from, to] of [
    ['Nhanh, rẻ — hợp tài liệu thường ngày', 'Nhanh, rẻ, hợp tài liệu thường ngày'],
    ['Suy luận mạnh nhất — tài liệu khó', 'Suy luận tốt nhất, hợp tài liệu khó'],
    ['Nghiên cứu sâu, chậm — không dùng để dịch', 'Chậm, làm nghiên cứu, không hợp để dịch'],
    ['Nghiên cứu sâu nhất — không dùng để dịch', 'Chậm nhất, làm nghiên cứu, không hợp để dịch'],
  ]) fixDesc.run(to, from);

  // Khuyến mại "100 credit chỉ 150k": database còn tỷ giá mặc định cũ (26.000đ hoặc 1.300đ)
  // thì đổi sang 1.500đ, một lần. Giá admin tự đặt khác thì giữ nguyên.
  const done = db.prepare("SELECT 1 FROM settings WHERE key = 'promo_150k_applied'").get();
  if (!done) {
    db.prepare("UPDATE settings SET value = '1500' WHERE key = 'vnd_per_credit' AND value IN ('26000', '1300')").run();
    db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES ('promo_150k_applied', '1')").run();
  }

  // Quà đăng ký tăng từ 0,5 lên 5 credit: database còn mức mặc định cũ thì đổi, một lần.
  // Mức admin tự đặt khác 0,5 thì giữ nguyên. Chỉ áp cho tài khoản đăng ký từ nay, không cộng bù tài khoản cũ.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'bonus_5_applied'").get()) {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'signup_bonus_micro' AND value = ?").run(String(5 * MICRO), String(Math.round(0.5 * MICRO)));
    db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES ('bonus_5_applied', '1')").run();
  }

  // Lồng tiếng video: job là dòng jobs kind='video'; thông tin riêng và kết quả từng phần ở hai bảng phụ.
  // Kết quả (cues_json, file phần) chỉ giữ tới khi trình duyệt ack hoặc quá video_result_ttl_hours (retention.purgeJob).
  db.exec(`CREATE TABLE IF NOT EXISTS video_jobs (
    job_id        INTEGER PRIMARY KEY REFERENCES jobs(id),
    source_kind   TEXT NOT NULL,
    video_id      TEXT,
    url           TEXT,
    title         TEXT,
    file_mime     TEXT,
    has_video     INTEGER NOT NULL DEFAULT 0,
    voice         TEXT NOT NULL DEFAULT 'none',
    ai_voice      TEXT,
    duration_sec  REAL NOT NULL DEFAULT 0,
    part_seconds  INTEGER NOT NULL DEFAULT 300,
    stage         TEXT NOT NULL DEFAULT 'fetch',
    progress      REAL NOT NULL DEFAULT 0,
    used_captions INTEGER NOT NULL DEFAULT 0,
    text_model    TEXT NOT NULL,
    prices_json   TEXT NOT NULL,
    warning       TEXT
  )`);
  // status: pending | running | done | failed. cues_json: [{i, start, end, text, translated, part}] (giây tính từ đầu video).
  db.exec(`CREATE TABLE IF NOT EXISTS video_parts (
    job_id      INTEGER NOT NULL REFERENCES jobs(id),
    n           INTEGER NOT NULL,
    start_sec   REAL NOT NULL,
    end_sec     REAL NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending',
    stage       TEXT,
    attempts    INTEGER NOT NULL DEFAULT 0,
    cues_json   TEXT,
    has_audio   INTEGER NOT NULL DEFAULT 0,
    has_video   INTEGER NOT NULL DEFAULT 0,
    cost_micro  INTEGER NOT NULL DEFAULT 0,
    acked_at    TEXT,
    PRIMARY KEY (job_id, n)
  )`);
  // Tách nhạc nền (Demucs) khi ghép giọng AI: giữ nhạc/tiếng động, bỏ giọng gốc.
  const vjCols = db.prepare('PRAGMA table_info(video_jobs)').all().map(c => c.name);
  if (!vjCols.includes('separate')) db.exec('ALTER TABLE video_jobs ADD COLUMN separate INTEGER NOT NULL DEFAULT 0');
  // Giọng AI: thêm hai track riêng (giọng lồng tiếng, nhạc nền/tiếng gốc) để trình duyệt tự chỉnh âm lượng từng track.
  const vpCols = db.prepare('PRAGMA table_info(video_parts)').all().map(c => c.name);
  if (!vjCols.includes('tts_engine')) db.exec('ALTER TABLE video_jobs ADD COLUMN tts_engine TEXT');
  // Tiến độ trong bước đang chạy của một phần (đọc giọng: số câu đã đọc / tổng).
  if (!vpCols.includes('stage_done')) db.exec('ALTER TABLE video_parts ADD COLUMN stage_done INTEGER');
  if (!vpCols.includes('stage_total')) db.exec('ALTER TABLE video_parts ADD COLUMN stage_total INTEGER');
  // VieNeu: duyệt cách đọc từ khó trước khi đọc giọng; từ điển của người dùng gửi kèm job (xoá khi job xong).
  if (!vjCols.includes('review_readings')) db.exec('ALTER TABLE video_jobs ADD COLUMN review_readings INTEGER NOT NULL DEFAULT 0');
  if (!vjCols.includes('lexicon_json')) db.exec('ALTER TABLE video_jobs ADD COLUMN lexicon_json TEXT');
  if (!vpCols.includes('readings_json')) db.exec('ALTER TABLE video_parts ADD COLUMN readings_json TEXT');
  if (!vpCols.includes('readings_ok')) db.exec('ALTER TABLE video_parts ADD COLUMN readings_ok INTEGER');
  if (!vpCols.includes('review_until')) db.exec('ALTER TABLE video_parts ADD COLUMN review_until INTEGER');
  // Lúc phần xong: dọn phần không ai lưu theo hạn riêng của từng phần, kể cả khi video còn đang chạy.
  if (!vpCols.includes('done_at')) db.exec('ALTER TABLE video_parts ADD COLUMN done_at TEXT');
  if (!vpCols.includes('has_stems')) db.exec('ALTER TABLE video_parts ADD COLUMN has_stems INTEGER NOT NULL DEFAULT 0');

  // Cabin bỏ model dịch đồng thời (ra từng cụm 2–3 giây), chuyển sang phiên dịch theo câu.
  db.prepare("UPDATE settings SET value = 'google/gemini-live-1' WHERE key = 'cabin_model' AND value IN ('google/gemini-4-live-translate', 'google/gemini-3.5-live-translate-preview')").run();
}

let db;

function getDb() {
  if (db) return db;
  // next build dựng sẵn trang giới thiệu: dùng database trống trong bộ nhớ, không đụng (và nâng cấp) dữ liệu thật.
  const building = process.env.NEXT_PHASE === 'phase-production-build';
  if (!building) fs.mkdirSync(DATA_DIR, { recursive: true });
  // Chỉ gán biến dùng chung khi khởi tạo xong: lỗi giữa chừng thì lần gọi sau làm lại từ đầu.
  const conn = new DatabaseSync(building ? ':memory:' : path.join(DATA_DIR, 'app.db'));
  try {
    // lower() của SQLite chỉ đổi chữ ASCII ('ĐẶNG' → 'ĐẶng'): tìm kiếm trong trang quản trị dùng ulower().
    conn.function('ulower', { deterministic: true }, v => (v == null ? null : String(v).normalize('NFC').toLowerCase()));
    conn.exec('PRAGMA busy_timeout = 5000;');
    // Ghi đè 0 lên chỗ vừa xoá: không có thì bản dịch đã xoá vẫn đọc được trong file database và bản sao lưu.
    conn.exec('PRAGMA secure_delete = ON;');
    conn.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    // Web và worker cùng khởi động trên database mới: khoá ghi trước khi đọc schema rồi nâng cấp,
    // để hai tiến trình không cùng ALTER TABLE.
    conn.exec('BEGIN IMMEDIATE');
    try {
      conn.exec(SCHEMA);
      const insSetting = conn.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);
      migrate(conn);
      conn.exec('COMMIT');
    } catch (e) {
      safeRollback(conn);
      throw e;
    }
    applyModelCatalog(conn);
  } catch (e) {
    conn.close();
    throw e;
  }
  db = conn;
  return db;
}

/** Chạy fn trong một transaction ghi (BEGIN IMMEDIATE để khoá sớm, tránh deadlock web/worker). */
function tx(fn) {
  const d = getDb();
  d.exec('BEGIN IMMEDIATE');
  try {
    const r = fn(d);
    d.exec('COMMIT');
    return r;
  } catch (err) {
    safeRollback(d);
    throw err;
  }
}

function getSetting(key) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : DEFAULT_SETTINGS[key];
}

function setSetting(key, value) {
  getDb().prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function jobDir(jobId) {
  return path.join(DATA_DIR, 'jobs', String(jobId));
}

/**
 * Đầu ngày hôm nay theo giờ Việt Nam (UTC+7), ở dạng giờ UTC như cột created_at.
 * datetime('now', 'start of day') là đầu ngày UTC, tức 07:00 sáng giờ Việt Nam.
 */
const VN_TODAY = "datetime('now', '+7 hours', 'start of day', '-7 hours')";

module.exports = { VN_TODAY, getDb, tx, getSetting, setSetting, jobDir, DATA_DIR, MICRO, DEFAULT_SETTINGS };

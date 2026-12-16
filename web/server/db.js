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
-- kind: signup_bonus | admin_adjust | topup | charge | refund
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
-- kind: pdf | image | docx | text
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
  units_done       INTEGER NOT NULL DEFAULT 0,
  input_tokens     INTEGER NOT NULL DEFAULT 0,
  output_tokens    INTEGER NOT NULL DEFAULT 0,
  cost_micro       INTEGER NOT NULL DEFAULT 0,
  estimate_micro   INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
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
  signup_bonus_micro: String(Math.round(0.5 * MICRO)),
  vnd_per_credit: '26000',
  max_upload_mb: '50',
  max_pdf_pages: '500',
  topup_min_vnd: '20000',
};

// Model gợi ý ban đầu: TẮT và GIÁ 0 cho tới khi admin nhập giá thật.
// Model giá 0 không bao giờ được phép bật (xem setModel ở billing.js).
const SEED_MODELS = [
  ['google/gemini-3.8-flash', 'Gemini 3.8 Flash', 'Nhanh, rẻ — hợp tài liệu thường ngày', 10],
  ['google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite', 'Rẻ nhất, nhanh nhất', 20],
  ['google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'Chất lượng cao, tốc độ tốt', 30],
  ['google/gemini-4-carbon', 'Gemini 4 Carbon', 'Suy luận mạnh nhất — tài liệu khó', 40],
  ['codex/gpt-6-sol', 'GPT-6 Sol', 'Model GPT của OpenAI', 50],
];

let db;

function getDb() {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

  const insModel = db.prepare(
    'INSERT OR IGNORE INTO models(id, label, description, sort_order) VALUES (?, ?, ?, ?)'
  );
  for (const m of SEED_MODELS) insModel.run(...m);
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
    d.exec('ROLLBACK');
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

module.exports = { getDb, tx, getSetting, setSetting, jobDir, DATA_DIR, MICRO };

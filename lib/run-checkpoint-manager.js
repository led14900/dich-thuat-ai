/**
 * run-checkpoint-manager.js — crash-safe progress for long conversion runs
 *
 * A 2500-page run used to hold every finished page in renderer memory and write
 * nothing until the very last page resolved. Cancelling at page 2400, an app
 * crash, or a power cut threw away hours of paid API calls.
 *
 * Each finished page is appended here as one JSON line instead. Append-only
 * JSONL is the right shape for this: a torn write damages at most the last line,
 * which is simply skipped on read, and appending costs the same at page 2500 as
 * at page 1.
 */

const fs = require('fs');
const path = require('path');
const { documentKeyFor } = require('./atomic-json-store');

class RunCheckpointManager {
  /**
   * @param {string} userDataDir Electron's userData directory
   */
  constructor(userDataDir) {
    this.dir = path.join(userDataDir, 'checkpoints');
  }

  _ensureDir() {
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { recursive: true });
  }

  /** Reject anything that could escape the checkpoints directory. */
  _fileFor(runId) {
    const safe = String(runId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safe) throw new Error('runId không hợp lệ');
    return path.join(this.dir, `${safe}.jsonl`);
  }

  /**
   * Record one finished page. Never throws: losing a checkpoint line must not
   * abort a translation run that is otherwise succeeding.
   *
   * Written synchronously on purpose. A buffered WriteStream would leave the
   * most recent pages in memory — exactly the pages a crash would destroy, and
   * exactly the ones this file exists to protect. One append per page, seconds
   * apart, so the syscall cost is irrelevant next to an API round trip.
   */
  append(runId, record) {
    try {
      this._ensureDir();
      const file = this._fileFor(runId);
      // Lần trước chết giữa lúc ghi để lại dòng dở dang không có '\n': nối thẳng
      // vào thì bản ghi đầu tiên của lần chạy tiếp dính vào dòng hỏng và bị bỏ
      // theo. Thêm '\n' để dòng hỏng đứng riêng (lúc đọc tự bị bỏ qua).
      const prefix = endsWithoutNewline(file) ? '\n' : '';
      // 'a' so a resumed run adds to what is there instead of truncating it.
      fs.appendFileSync(file, prefix + JSON.stringify(record) + '\n');
      return true;
    } catch (err) {
      console.error('[checkpoint] không ghi được:', err.message);
      return false;
    }
  }

  /**
   * Read back every page recorded for a run, newest entry per page winning so a
   * retried page replaces its earlier failure.
   * @returns {Array<object>} sorted by page number
   */
  read(runId) {
    let raw;
    try {
      raw = fs.readFileSync(this._fileFor(runId), 'utf8');
    } catch {
      return []; // no checkpoint yet is a normal state, not an error
    }

    const byPage = new Map();
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const rec = JSON.parse(trimmed);
        if (rec && Number.isFinite(rec.page)) byPage.set(rec.page, rec);
      } catch {
        // Torn final line from an interrupted write — skipping it is the point.
      }
    }

    return [...byPage.values()].sort((a, b) => a.page - b.page);
  }

  /** Delete a run's checkpoint — called once its output is safely written. */
  clear(runId) {
    try { fs.unlinkSync(this._metaFileFor(runId)); } catch { /* may not exist */ }
    try {
      fs.unlinkSync(this._fileFor(runId));
      return true;
    } catch {
      return false;
    }
  }

  _metaFileFor(runId) {
    return this._fileFor(runId).replace(/\.jsonl$/, '.meta.json');
  }

  /**
   * Remember which document a run belongs to, so "Chạy tiếp" can tell the user
   * what they are resuming instead of showing a bare run id.
   */
  saveMeta(runId, meta) {
    try {
      this._ensureDir();
      // Gộp với meta đang có, để nơi gọi chỉ cần sửa một trường (ví dụ đánh dấu
      // đã ghi vào Lịch sử) mà không phải đọc rồi ghi lại toàn bộ.
      const merged = { ...(this.readMeta(runId) || {}), ...meta };
      // Ghi tạm rồi rename: đứt giữa chừng không để lại meta rách làm mất
      // liên kết giữa checkpoint và tài liệu.
      const file = this._metaFileFor(runId);
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(merged, null, 2));
        fs.renameSync(tmp, file);
      } catch (err) {
        try { fs.unlinkSync(tmp); } catch { /* không có file tạm */ }
        throw err;
      }
      return true;
    } catch (err) {
      console.error('[checkpoint] không lưu được meta:', err.message);
      return false;
    }
  }

  readMeta(runId) {
    try {
      return JSON.parse(fs.readFileSync(this._metaFileFor(runId), 'utf8'));
    } catch {
      return null;
    }
  }

  /** List unfinished runs so the UI can offer to resume them. */
  list() {
    try {
      return fs.readdirSync(this.dir)
        .filter(f => f.endsWith('.jsonl'))
        .map(f => {
          const runId = f.slice(0, -6);
          let stat = null;
          try { stat = fs.statSync(path.join(this.dir, f)); } catch { }
          return {
            runId,
            savedAt: stat?.mtimeMs || 0,
            bytes: stat?.size || 0,
            meta: this.readMeta(runId),
          };
        })
        .sort((a, b) => b.savedAt - a.savedAt);
    } catch {
      return [];
    }
  }

  /** Most recent unfinished run for a given document, if any. */
  findForFile(filePath) {
    if (!filePath) return null;
    // So theo khoá chuẩn hoá như Lịch sử/Thống kê: "D:/a.pdf" và "d:\\a.pdf"
    // trên Windows là cùng một file.
    const key = documentKeyFor(filePath);
    return this.list().find(r => r.meta?.filePath && documentKeyFor(r.meta.filePath) === key) || null;
  }

  /** Drop checkpoints older than `days` so abandoned runs cannot pile up. */
  pruneOlderThan(days = 7) {
    const n = Number(days);
    // Số âm / NaN đặt mốc cắt vào tương lai và xoá sạch mọi checkpoint.
    if (!Number.isFinite(n) || n <= 0) return 0;
    const cutoff = Date.now() - n * 86400_000;
    let removed = 0;
    for (const entry of this.list()) {
      if (entry.savedAt && entry.savedAt < cutoff && this.clear(entry.runId)) removed++;
    }
    // .meta.json mồ côi (lần chạy dừng trước trang đầu tiên): list() không
    // thấy chúng nên trước đây không bao giờ được dọn.
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (!f.endsWith('.meta.json')) continue;
        const full = path.join(this.dir, f);
        if (fs.existsSync(full.replace(/\.meta\.json$/, '.jsonl'))) continue;
        try {
          if (fs.statSync(full).mtimeMs < cutoff) { fs.unlinkSync(full); removed++; }
        } catch { /* đã bị xoá */ }
      }
    } catch { /* chưa có thư mục */ }
    return removed;
  }
}

/** File tồn tại, không rỗng và byte cuối không phải '\n'. */
function endsWithoutNewline(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(fd);
    if (size === 0) return false;
    const b = Buffer.alloc(1);
    fs.readSync(fd, b, 0, 1, size - 1);
    return b[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* bỏ qua */ }
  }
}

module.exports = RunCheckpointManager;

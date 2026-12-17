const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const {
  writeJsonAtomic, writeFileAtomic, readJsonSafe, SerialQueue, documentKeyFor, attemptKeyFor, withRetry,
} = require('./atomic-json-store');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

// Tên file nội dung do chính module này sinh ra; mọi giá trị khác (dữ liệu bị
// sửa tay, đường dẫn "../") đều bị bỏ qua thay vì đọc/xoá file ngoài thư mục.
const CONTENT_FILE_RE = /^[A-Za-z0-9_-]{1,128}\.[0-9a-f]{8}\.md\.gz$/;
// Trường nội bộ, không trả ra ngoài qua getAll() để hình dạng dữ liệu giữ như cũ.
const INTERNAL_FIELDS = ['markdownData', 'markdownFile', 'attemptId'];

function publicMeta(h) {
  const meta = { ...h };
  for (const k of INTERNAL_FIELDS) delete meta[k];
  return meta;
}

/**
 * Lịch sử dịch của bản desktop.
 *
 * Trước đây nội dung Markdown (gzip + base64) của MỌI tài liệu nằm chung trong
 * translation_history.json và trong RAM: đổi một đường dẫn lưu cũng phải
 * JSON.stringify, chép .bak và fsync lại toàn bộ kho. Giờ file JSON chỉ giữ
 * metadata; nội dung từng mục nằm ở translation_history_content/<file>.md.gz
 * và chỉ được đọc khi getMarkdown(id) cần.
 *
 * Dữ liệu kiểu cũ (markdownData nhúng trong JSON) vẫn đọc được, và được chuyển
 * sang file riêng một lần, tự động, ngay sau lần tải đầu tiên.
 */
class HistoryManager {
  constructor(userDataPath) {
    this.historyFile = path.join(userDataPath, 'translation_history.json');
    this.contentDir = path.join(userDataPath, 'translation_history_content');
    this.historyCache = null;
    // Lượt đọc đĩa đầu tiên, dùng chung cho mọi nơi gọi đồng thời.
    this._loadPromise = null;
    // Lượt chuyển dữ liệu kiểu cũ (nếu có), để test/nơi gọi có thể chờ.
    this._migration = null;
    // Mot hang doi duy nhat cho moi thao tac doc-sua-ghi.
    this.queue = new SerialQueue();
  }

  /**
   * Loads the history array from the JSON file into memory cache
   */
  async _loadHistory() {
    if (this.historyCache !== null) {
      return this.historyCache;
    }
    // Hai lượt đọc song song lúc khởi động (getAll ngoài hàng đợi + addEntry
    // trong hàng đợi) từng cùng đọc đĩa; lượt về sau gán đè cache bằng mảng cũ
    // và làm mất mục vừa thêm. Chỉ đọc một lần, mọi nơi chờ cùng một promise.
    if (!this._loadPromise) {
      this._loadPromise = readJsonSafe(this.historyFile, { history: [] })
        .then(parsed => {
          if (this.historyCache === null) {
            // File chứa JSON hợp lệ nhưng là `null` thì parsed.history ném TypeError.
            this.historyCache = Array.isArray(parsed?.history) ? parsed.history : [];
            this._scheduleMigration();
          }
          return this.historyCache;
        })
        .finally(() => { this._loadPromise = null; });
    }
    return this._loadPromise;
  }

  /** Còn mục nào nhúng nội dung trong JSON thì xếp hàng chuyển ra file riêng (một lần). */
  _scheduleMigration() {
    if (this._migration || !this.historyCache.some(h => typeof h?.markdownData === 'string' && h.markdownData)) return;
    this._migration = this.queue.run(() => this._migrateInline()).catch(err => {
      // Không chuyển được thì dữ liệu vẫn nằm nguyên trong JSON và vẫn đọc được.
      console.error('Không chuyển được nội dung lịch sử sang file riêng:', err);
    });
  }

  async _migrateInline() {
    await this._loadHistory();
    let changed = false;
    const next = [];
    for (const h of this.historyCache) {
      if (typeof h?.markdownData === 'string' && h.markdownData) {
        try {
          const file = this._newContentName(h.id);
          await writeFileAtomic(this._contentPath(file), Buffer.from(h.markdownData, 'base64'));
          const { markdownData, ...rest } = h;
          next.push({ ...rest, markdownFile: file });
          changed = true;
          continue;
        } catch (err) {
          // id lạ hoặc ghi lỗi: giữ nội dung nhúng như cũ, vẫn đọc được.
          console.error('Không tách được nội dung của một mục lịch sử:', err.message);
        }
      }
      next.push(h);
    }
    if (changed) await this._commit(next);
  }

  _newContentName(id) {
    const s = String(id || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(s)) throw new Error('id lịch sử không hợp lệ');
    // Tên có hậu tố ngẫu nhiên: updateEntry ghi nội dung mới ra file MỚI rồi mới
    // đổi metadata, nên ghi metadata lỗi thì nội dung cũ vẫn nguyên vẹn.
    return `${s}.${crypto.randomBytes(4).toString('hex')}.md.gz`;
  }

  _contentPath(file) {
    if (typeof file !== 'string' || !CONTENT_FILE_RE.test(file)) throw new Error('tên file nội dung không hợp lệ');
    return path.join(this.contentDir, file);
  }

  /** Xoá file nội dung, bỏ qua khi không có. Không ném lỗi: metadata đã đúng. */
  async _removeContent(file) {
    if (!file) return;
    try {
      await withRetry(() => fs.unlink(this._contentPath(file)));
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Không xoá được nội dung lịch sử:', err.message);
    }
  }

  /**
   * Ghi bản mới `next` xuống đĩa rồi MỚI thay cache. Sửa cache trước rồi ghi
   * hỏng thì RAM và đĩa lệch nhau, lần ghi sau lưu luôn thay đổi đã báo lỗi.
   * Cố tình KHÔNG bắt lỗi: renderer dựa vào kết quả này để quyết định có xoá
   * checkpoint hay không.
   */
  async _commit(next, opts) {
    await writeJsonAtomic(this.historyFile, { history: next }, opts);
    this.historyCache = next;
  }

  /**
   * Add a new entry to the history
   *
   * Idempotent theo khoá lượt ghi (attemptKeyFor): app tắt giữa lúc ghi Lịch
   * sử và lúc đánh dấu checkpoint "đã ghi" thì lần khởi động sau gọi lại với
   * đúng dữ liệu đó — trả lại id cũ thay vì tạo mục trùng.
   */
  async addEntry(entryData) {
    return this.queue.run(async () => {
    await this._loadHistory();

    const attemptId = attemptKeyFor(entryData);
    if (attemptId) {
      const existing = this.historyCache.find(h => h.attemptId === attemptId);
      if (existing) return existing.id;
    }

    const id = crypto.randomUUID();
    // Nội dung ghi ra file riêng TRƯỚC, metadata sau: chết giữa hai bước chỉ để
    // lại một file mồ côi, không bao giờ có mục lịch sử trỏ tới nội dung thiếu.
    let markdownFile = null;
    if (entryData.markdownContent) {
      markdownFile = this._newContentName(id);
      await writeFileAtomic(this._contentPath(markdownFile), await gzip(entryData.markdownContent));
    }

    const newEntry = {
      id,
      timestamp: new Date().toISOString(),
      inputFile: entryData.inputFile,
      // Cung mot duong dan la cung mot tai lieu, du dich lai bao nhieu lan.
      documentKey: documentKeyFor(entryData.inputFile),
      inputType: entryData.inputType,
      pageCount: entryData.pageCount ?? 1,
      // `|| 1` cu bien 0 thanh 1: mot lan huy chua xong trang nao van duoc
      // ghi la da xu ly mot trang.
      pagesProcessed: entryData.pagesProcessed ?? 0,
      sourceLang: entryData.sourceLang || 'auto',
      targetLang: entryData.targetLang,
      translateMode: entryData.translateMode,
      // So trang GOC cua tung khoi trong markdownContent. Trang loi va trang bi
      // bo qua khong co trong markdown, nen thieu mang nay thi luc tai lai file
      // Word chan trang se danh so sai.
      pageNumbers: Array.isArray(entryData.pageNumbers) ? entryData.pageNumbers : null,
      model: entryData.model,
      totalTokens: entryData.totalTokens || 0,
      costUSD: entryData.costUSD || 0,
      elapsedMs: entryData.elapsedMs || 0,
      outputPath: entryData.outputPath,
      success: entryData.success !== false,
      // completed | partial | cancelled | interrupted. Giu `success` cho ban
      // ghi cu va cho cho nao chi can biet dung/sai.
      status: entryData.status || (entryData.success === false ? 'cancelled' : 'completed'),
      // Lần dịch dang dở còn một checkpoint trên đĩa. Giữ id ở đây để xoá mục
      // lịch sử là xoá luôn checkpoint, không để lại dữ liệu người dùng tưởng
      // đã xoá.
      runId: entryData.runId || null,
      markdownFile, // tên file gzip trong translation_history_content
    };
    if (attemptId) newEntry.attemptId = attemptId;

    try {
      await this._commit([newEntry, ...this.historyCache]);
    } catch (err) {
      await this._removeContent(markdownFile);
      throw err;
    }
    return newEntry.id;
    });
  }

  /**
   * Get paginated history entries (consistently returns { items, total } shape)
   */
  async getAll(page, pageSize) {
    await this._loadHistory();
    const total = this.historyCache.length;

    let items;
    if (page === undefined || pageSize === undefined) {
      items = this.historyCache.map(publicMeta);
    } else {
      // page <= 0 cho startIndex âm, slice cắt ngược từ cuối mảng.
      const safePage = Math.max(1, Math.floor(Number(page)) || 1);
      const safeSize = Math.max(1, Math.floor(Number(pageSize)) || 1);
      const startIndex = (safePage - 1) * safeSize;
      items = this.historyCache.slice(startIndex, startIndex + safeSize).map(publicMeta);
    }

    return {
      items,
      total
    };
  }

  /**
   * Get full markdown content of an entry
   */
  async getMarkdown(id) {
    await this._loadHistory();
    const entry = this.historyCache.find(h => h.id === id);
    if (!entry) return null;

    try {
      let buffer;
      if (typeof entry.markdownData === 'string' && entry.markdownData) {
        // Mục kiểu cũ chưa kịp chuyển (hoặc chuyển lỗi): đọc thẳng từ JSON.
        buffer = Buffer.from(entry.markdownData, 'base64');
      } else if (entry.markdownFile) {
        const file = this._contentPath(entry.markdownFile);
        buffer = await withRetry(() => fs.readFile(file));
      } else {
        return null;
      }
      const unzipped = await gunzip(buffer);
      return unzipped.toString('utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Lỗi đọc/giải nén markdown:', err);
      return null;
    }
  }

  /**
   * Xoá một mục. Trả về chính mục vừa xoá, để nơi gọi xoá nốt checkpoint VÀ bản ghi thống
   * kê tương ứng. Trước đây chỉ trả về runId nên thống kê không có cách nào
   * biết mục nào vừa bị xoá.
   */
  async deleteEntry(id) {
    return this.queue.run(async () => {
      await this._loadHistory();
      const entry = this.historyCache.find(h => h.id === id) || null;
      // Không có mục đó (bấm xoá hai lần): đừng ghi lại cả file và xoá .bak vô ích.
      if (!entry) return null;
      // purgeBackup: bản .bak còn giữ nội dung tài liệu vừa xoá.
      await this._commit(this.historyCache.filter(h => h.id !== id), { purgeBackup: true });
      // Metadata đã không còn trỏ tới file nội dung: xoá nó sau cùng.
      await this._removeContent(entry.markdownFile);
      return entry;
    });
  }

  /**
   * Update the output path of a history entry
   */
  async updateOutputPath(id, outputPath) {
    return this.queue.run(async () => {
      await this._loadHistory();
      const idx = this.historyCache.findIndex(h => h.id === id);
      if (idx === -1) return false;
      const next = this.historyCache.slice();
      next[idx] = { ...next[idx], outputPath };
      await this._commit(next);
      return true;
    });
  }

  /**
   * Update fields of a history entry
   */
  async updateEntry(id, fields) {
    if (!fields || typeof fields !== 'object') return false;
    return this.queue.run(async () => {
    await this._loadHistory();
    const idx = this.historyCache.findIndex(h => h.id === id);
    if (idx === -1) return false;
    const entry = { ...this.historyCache[idx] };
    const oldFile = entry.markdownFile || null;
    let newFile = null;
    let dropOld = false;
    if (fields.markdownContent !== undefined) {
      delete entry.markdownData;
      if (fields.markdownContent) {
        newFile = this._newContentName(id);
        await writeFileAtomic(this._contentPath(newFile), await gzip(fields.markdownContent));
        entry.markdownFile = newFile;
      } else {
        entry.markdownFile = null;
      }
      dropOld = true;
    }
    // id là khoá định danh, không cho ghi đè; documentKey suy ra từ inputFile
    // như addEntry, để hai trường không lệch nhau. Trường nội bộ trỏ tới file
    // nội dung cũng không cho ghi từ ngoài vào.
    const SKIP = new Set(['markdownContent', 'id', 'documentKey', ...INTERNAL_FIELDS, '__proto__', 'constructor', 'prototype']);
    for (const [key, val] of Object.entries(fields)) {
      if (!SKIP.has(key)) {
        entry[key] = val;
      }
    }
    if (fields.inputFile !== undefined) entry.documentKey = documentKeyFor(fields.inputFile);
    const next = this.historyCache.slice();
    next[idx] = entry;
    try {
      await this._commit(next);
    } catch (err) {
      await this._removeContent(newFile);
      throw err;
    }
    if (dropOld && oldFile !== newFile) await this._removeContent(oldFile);
    return true;
    });
  }

  /** Xoá toàn bộ lịch sử. Trả về toàn bộ mục đã xoá để nơi gọi dọn checkpoint và thống kê theo. */
  async clearAll() {
    return this.queue.run(async () => {
      await this._loadHistory();
      const removed = this.historyCache;
      await this._commit([], { purgeBackup: true });
      // Xoá cả thư mục nội dung: dọn luôn file mồ côi (tiến trình chết giữa lúc
      // ghi/xoá) mà người dùng tưởng đã xoá.
      await fs.rm(this.contentDir, { recursive: true, force: true }).catch(err => {
        console.error('Không xoá được thư mục nội dung lịch sử:', err.message);
      });
      return removed;
    });
  }
}

module.exports = HistoryManager;

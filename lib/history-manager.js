const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { writeJsonAtomic, readJsonSafe, SerialQueue, documentKeyFor } = require('./atomic-json-store');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

class HistoryManager {
  constructor(userDataPath) {
    this.historyFile = path.join(userDataPath, 'translation_history.json');
    this.historyCache = null;
    // Lượt đọc đĩa đầu tiên, dùng chung cho mọi nơi gọi đồng thời.
    this._loadPromise = null;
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
          }
          return this.historyCache;
        })
        .finally(() => { this._loadPromise = null; });
    }
    return this._loadPromise;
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
   */
  async addEntry(entryData) {
    return this.queue.run(async () => {
    await this._loadHistory();

    // Compress markdown content to save space
    let compressedMarkdown = null;
    if (entryData.markdownContent) {
      const buffer = await gzip(entryData.markdownContent);
      compressedMarkdown = buffer.toString('base64');
    }

    const newEntry = {
      id: crypto.randomUUID(),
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
      markdownData: compressedMarkdown // base64 gzipped text
    };

    await this._commit([newEntry, ...this.historyCache]);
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
      items = this.historyCache.map(h => {
        const { markdownData, ...meta } = h;
        return meta;
      });
    } else {
      // page <= 0 cho startIndex âm, slice cắt ngược từ cuối mảng.
      const safePage = Math.max(1, Math.floor(Number(page)) || 1);
      const safeSize = Math.max(1, Math.floor(Number(pageSize)) || 1);
      const startIndex = (safePage - 1) * safeSize;
      pageSize = safeSize;
      items = this.historyCache.slice(startIndex, startIndex + pageSize).map(h => {
        const { markdownData, ...meta } = h;
        return meta;
      });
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
    if (!entry || !entry.markdownData) return null;

    try {
      const buffer = Buffer.from(entry.markdownData, 'base64');
      const unzipped = await gunzip(buffer);
      return unzipped.toString('utf8');
    } catch (err) {
      console.error('Lỗi giải nén markdown:', err);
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
    if (idx !== -1) {
      const entry = { ...this.historyCache[idx] };
      if (fields.markdownContent !== undefined) {
        if (fields.markdownContent) {
          const buffer = await gzip(fields.markdownContent);
          entry.markdownData = buffer.toString('base64');
        } else {
          entry.markdownData = null;
        }
      }
      // id là khoá định danh, không cho ghi đè; documentKey suy ra từ inputFile
      // như addEntry, để hai trường không lệch nhau.
      const SKIP = new Set(['markdownContent', 'id', 'documentKey', '__proto__', 'constructor', 'prototype']);
      for (const [key, val] of Object.entries(fields)) {
        if (!SKIP.has(key)) {
          entry[key] = val;
        }
      }
      if (fields.inputFile !== undefined) entry.documentKey = documentKeyFor(fields.inputFile);
      const next = this.historyCache.slice();
      next[idx] = entry;
      await this._commit(next);
      return true;
    }
    return false;
    });
  }

  /** Xoá toàn bộ lịch sử. Trả về toàn bộ mục đã xoá để nơi gọi dọn checkpoint và thống kê theo. */
  async clearAll() {
    return this.queue.run(async () => {
      await this._loadHistory();
      const removed = this.historyCache;
      await this._commit([], { purgeBackup: true });
      return removed;
    });
  }
}

module.exports = HistoryManager;

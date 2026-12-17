const fs = require('fs/promises');
const path = require('path');
const { writeJsonAtomic, readJsonSafe, SerialQueue, documentKeyFor, attemptKeyFor } = require('./atomic-json-store');

/** Chuẩn hoá một bản ghi thống kê, dùng chung cho di cư và addRecord. */
function normalizeRecord(r) {
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const attemptId = attemptKeyFor(r);
  return {
    // Chỉ có ở lượt ghi cần chống trùng (xem attemptKeyFor); bản ghi khác giữ hình dạng cũ.
    ...(attemptId ? { attemptId } : {}),
    timestamp: r.timestamp || new Date().toISOString(),
    documentKey: r.documentKey || null,
    inputFile: r.inputFile || null,
    runId: r.runId || null,
    pageCount: r.pageCount ?? 1,
    pagesProcessed: r.pagesProcessed ?? 0,
    sourceLang: r.sourceLang,
    targetLang: r.targetLang,
    model: r.model,
    totalTokens: num(r.totalTokens),
    costUSD: num(r.costUSD),
    success: r.success !== false,
    status: r.status || (r.success === false ? 'cancelled' : 'completed'),
  };
}

class StatsManager {
  constructor(userDataPath) {
    this.statsFile = path.join(userDataPath, 'translation_stats.json');
    // Hai addRecord chay song song tung doc cung mot anh chup roi ghi de len
    // nhau, lam mat mot ban ghi. Xep hang tuan tu.
    this.queue = new SerialQueue();
  }

  async _loadStats() {
    const parsed = await readJsonSafe(this.statsFile, { stats: [] });
    // JSON hợp lệ nhưng là `null` thì parsed.stats ném TypeError.
    return Array.isArray(parsed?.stats) ? parsed.stats : [];
  }

  async _saveStats(statsArray, opts) {
    await writeJsonAtomic(this.statsFile, { stats: statsArray }, opts);
  }

  /**
   * Migrate existing history entries into stats file on first launch
   */
  async ensureStatsInitialized(historyManager) {
    // Chạy trong hàng đợi: addRecord chen vào giữa lúc di cư thì bản ghi mới
    // bị bản di cư ghi đè.
    return this.queue.run(() => this._initStats(historyManager));
  }

  async _initStats(historyManager) {
    try {
      await fs.access(this.statsFile);
    } catch (err) {
      // Còn .bak thì readJsonSafe sẽ tự khôi phục từ đó; dựng lại từ lịch sử
      // lúc này sẽ đè mất bản dự phòng (và hồi sinh thống kê đã chủ động xoá).
      const hasBackup = await fs.access(`${this.statsFile}.bak`).then(() => true, () => false);
      if (err.code === 'ENOENT' && !hasBackup) {
        console.log('Initializing stats database from translation history...');
        try {
          // Dùng API công khai (không kèm markdownData) thay vì _loadHistory.
          const { items: historyEntries } = await historyManager.getAll();
          const stats = historyEntries.map(normalizeRecord);
          await this._saveStats(stats);
        } catch (migrationErr) {
          console.error('Lỗi di cư dữ liệu lịch sử sang thống kê:', migrationErr);
        }
      }
    }
  }

  /**
   * Một bản ghi thống kê là MỘT PHIÊN xử lý, không phải một tài liệu.
   *
   * `pagesProcessed` phải là số trang dịch được TRONG PHIÊN NÀY, không phải
   * tổng luỹ kế. Trước đây lần "Chạy tiếp" ghi tổng cả trang của lần trước,
   * nên tài liệu 10 trang huỷ ở trang 4 rồi chạy tiếp bị cộng thành 14 trang.
   *
   * `documentKey` và `runId` để Dashboard đếm được tài liệu duy nhất và số
   * lần dịch, thay vì đếm số bản ghi.
   */
  async addRecord(record) {
    return this.queue.run(async () => {
      try {
        const stats = await this._loadStats();
        const rec = normalizeRecord(record);
        // Lượt ghi lặp lại sau sự cố (cùng khoá) đã có trong thống kê: bỏ qua,
        // không cộng chi phí hai lần.
        if (rec.attemptId && stats.some(s => s && s.attemptId === rec.attemptId)) return;
        stats.push(rec);
        await this._saveStats(stats);
      } catch (err) {
        console.error('Lỗi thêm bản ghi thống kê:', err);
      }
    });
  }

  async getAll() {
    // Qua hàng đợi: đọc ngay sau xoá/thêm mà lượt ghi chưa xong thì nhận dữ
    // liệu cũ, hoặc đụng lúc file đang được rename trên Windows.
    return this.queue.run(() => this._loadStats());
  }

  /**
   * Xoá các bản ghi thống kê thuộc về những mục lịch sử vừa bị xoá.
   *
   * Người dùng xoá một mục trong Lịch sử là muốn xoá hẳn lần dịch đó, nhưng
   * thống kê nằm ở file riêng nên trước đây vẫn còn nguyên — mở Thống kê lên
   * vẫn thấy chi phí của thứ mình tưởng đã xoá.
   *
   * Ghép theo `runId`. Bản ghi cũ (trước 1.2.10) không có runId thì ghép theo
   * cùng file và thời điểm lệch dưới 1 phút — lịch sử và thống kê của cùng một
   * lần dịch luôn được ghi cách nhau vài mili giây.
   */
  async deleteForHistoryEntries(entries) {
    const list = (entries || []).filter(Boolean);
    if (list.length === 0) return { deletedCount: 0 };

    const runIds = new Set(list.map(e => e.runId).filter(Boolean));
    const loose = list
      .filter(e => !e.runId && e.timestamp)
      .map(e => ({ key: e.documentKey || null, file: e.inputFile || null, at: new Date(e.timestamp).getTime() }))
      .filter(e => Number.isFinite(e.at));

    // Cùng một tài liệu? Hai bên đều có documentKey thì phải trùng; chỉ một bên
    // có thì là hai thời kỳ dữ liệu khác nhau, coi là không khớp (không xoá khi
    // mơ hồ). Cả hai đều thiếu thì so đường dẫn (đã chuẩn hoá); thiếu cả đường
    // dẫn thì không đủ bằng chứng, giữ lại thay vì xoá nhầm tài liệu khác.
    const sameDoc = (e, rec) => {
      if (e.key && rec.documentKey) return e.key === rec.documentKey;
      if (e.key || rec.documentKey) return false;
      if (e.file && rec.inputFile) return documentKeyFor(e.file) === documentKeyFor(rec.inputFile);
      return false;
    };

    return this.queue.run(async () => {
      const stats = await this._loadStats();
      const kept = stats.filter(rec => {
        if (rec.runId && runIds.has(rec.runId)) return false;
        if (!rec.runId && loose.length && rec.timestamp) {
          const at = new Date(rec.timestamp).getTime();
          const hit = loose.some(e => Math.abs(at - e.at) < 60000 && sameDoc(e, rec));
          if (hit) return false;
        }
        return true;
      });
      // Không xoá gì thì đừng ghi lại file và xoá .bak vô ích.
      if (kept.length === stats.length) return { deletedCount: 0 };
      await this._saveStats(kept, { purgeBackup: true });
      return { deletedCount: stats.length - kept.length };
    });
  }

  /**
   * Delete statistics records older than a certain number of days
   */
  async deleteOlderThan(days) {
    const n = Number(days);
    // NaN, 0, so am hay "30abc" loc het sach ban ghi ma nguoi dung khong he
    // yeu cau. So qua lon lam cutoff thanh Invalid Date -> xoa het.
    if (!Number.isSafeInteger(n) || n <= 0 || n > 36500) {
      throw new Error('Số ngày không hợp lệ.');
    }
    return this.queue.run(async () => {
    try {
      const stats = await this._loadStats();
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - n);
      
      const filtered = stats.filter(item => {
        if (!item.timestamp) return true; // keep if no timestamp
        const itemDate = new Date(item.timestamp);
        // Timestamp hỏng: giữ lại như bản ghi thiếu timestamp, đừng xoá nhầm.
        if (Number.isNaN(itemDate.getTime())) return true;
        return itemDate >= cutoff; // keep only if it is newer than cutoff
      });

      if (filtered.length === stats.length) return { success: true, deletedCount: 0 };
      await this._saveStats(filtered, { purgeBackup: true });
      return { success: true, deletedCount: stats.length - filtered.length };
    } catch (err) {
      console.error('Lỗi khi xóa thống kê cũ:', err);
      throw err;
    }
    });
  }

  /**
   * Delete all statistics records
   */
  async clearAll() {
    return this.queue.run(async () => {
      try {
        await this._saveStats([], { purgeBackup: true });
        return { success: true };
      } catch (err) {
        console.error('Lỗi khi xóa toàn bộ thống kê:', err);
        throw err;
      }
    });
  }
}

module.exports = StatsManager;

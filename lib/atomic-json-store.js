const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Đọc/ghi một file JSON sao cho mất điện giữa chừng không xoá sạch dữ liệu.
 *
 * Trước đây lịch sử và thống kê ghi thẳng đè lên file chính. Tiến trình chết
 * sau khi file đã bị cắt về 0 byte nhưng chưa ghi xong để lại một file JSON
 * rách; lần đọc sau bắt lỗi parse rồi trả về mảng rỗng, và lần ghi tiếp theo
 * đè nốt phần còn lại. Toàn bộ lịch sử biến mất mà không báo gì.
 *
 * Nên: ghi ra file tạm cùng thư mục rồi rename đè lên file chính (rename trên
 * cùng ổ đĩa là thao tác nguyên tử), và giữ lại bản trước đó làm phao cứu sinh.
 */

// File chính đang hỏng (đã phải đọc từ .bak): lần ghi tới KHÔNG được chép
// file hỏng đè lên bản dự phòng còn tốt.
const corruptMain = new Set();

// Lỗi khoá file tạm thời (antivirus, trình lập chỉ mục trên Windows giữ file
// vài chục ms). Không phải file hỏng: thử lại thay vì coi là mất dữ liệu.
const TRANSIENT_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function withRetry(fn, tries = 5) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!TRANSIENT_CODES.has(err.code) || i >= tries - 1) throw err;
      await sleep(30 * (i + 1));
    }
  }
}

/**
 * Ghi nguyên tử. Ném lỗi thay vì nuốt, để nơi gọi biết mà đừng xoá checkpoint.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.purgeBackup] xoá luôn bản .bak sau khi ghi xong. Dùng
 *   khi người dùng XOÁ dữ liệu: để lại .bak thì nội dung tưởng đã xoá vẫn nằm
 *   trên đĩa, và còn có thể bị khôi phục lại nếu file chính hỏng.
 */
async function writeJsonAtomic(filePath, data, opts = {}) {
  const dir = path.dirname(filePath);
  // Tên tạm riêng cho từng lần ghi: hai lần ghi cùng file trong một tiến trình
  // mà dùng chung tên tạm thì giẫm lên nhau.
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  const backup = `${filePath}.bak`;

  await fs.mkdir(dir, { recursive: true });
  try {
    // fsync trước khi rename: không có nó, mất điện có thể để lại file chính
    // đã được đổi tên nhưng dữ liệu chưa xuống đĩa (file 0 byte).
    const fh = await fs.open(tmp, 'w');
    try {
      await fh.writeFile(JSON.stringify(data, null, 2), 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }

    // Bản cũ thành phao trước khi bị thay. Không có file cũ thì bỏ qua.
    if (!opts.purgeBackup && !corruptMain.has(filePath)) {
      try {
        await fs.copyFile(filePath, backup);
      } catch (err) {
        if (err.code !== 'ENOENT') console.error('Không tạo được bản sao dự phòng:', err.message);
      }
    }

    // Windows hay trả EPERM/EBUSY khi file đích vừa bị antivirus mở để quét
    // sau lệnh copyFile ở trên; thử lại vài lần thay vì huỷ cả lần ghi.
    await withRetry(() => fs.rename(tmp, filePath));
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
  corruptMain.delete(filePath);

  if (opts.purgeBackup) {
    try {
      await withRetry(() => fs.unlink(backup));
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Không xoá được thì ít nhất đè .bak bằng dữ liệu mới: để nguyên thì
        // nội dung người dùng vừa xoá vẫn nằm đó và readJsonSafe có thể khôi
        // phục lại nó khi file chính hỏng.
        console.error('Không xoá được bản dự phòng, ghi đè bằng dữ liệu mới:', err.message);
        await fs.copyFile(filePath, backup).catch(e => {
          console.error('Không ghi đè được bản dự phòng:', e.message);
        });
      }
    }
  }
}

/**
 * Ghi nguyên tử một file nhị phân/văn bản (file tạm + fsync + rename), không
 * giữ .bak. Dùng cho nội dung lịch sử tách riêng từng mục: mỗi file chỉ thuộc
 * một mục nên không cần phao dự phòng như file chỉ mục.
 */
async function writeFileAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const fh = await fs.open(tmp, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await withRetry(() => fs.rename(tmp, filePath));
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

/**
 * Đọc JSON, tự quay về bản dự phòng nếu file chính hỏng.
 * File chưa tồn tại trả về `fallback` — đó là trạng thái bình thường lần đầu chạy.
 */
async function readJsonSafe(filePath, fallback) {
  let mainErr;
  try {
    return JSON.parse(await withRetry(() => fs.readFile(filePath, 'utf8')));
  } catch (err) {
    mainErr = err;
  }

  // File đang bị khoá (thử lại vẫn không được) KHÔNG phải file hỏng. Trả về
  // `fallback` rỗng ở đây thì nơi gọi cache mảng rỗng và lần ghi sau đè mất
  // toàn bộ dữ liệu cũ; ném lỗi để thao tác này thất bại, lần sau đọc lại.
  if (TRANSIENT_CODES.has(mainErr.code)) throw mainErr;

  if (mainErr.code !== 'ENOENT') {
    console.error(`File ${path.basename(filePath)} hỏng, thử bản dự phòng:`, mainErr.message);
  }
  try {
    // Thử .bak cả khi thiếu file chính (bị xoá/đổi tên giữa chừng).
    const data = JSON.parse(await fs.readFile(`${filePath}.bak`, 'utf8'));
    if (mainErr.code !== 'ENOENT') corruptMain.add(filePath);
    return data;
  } catch (bakErr) {
    if (mainErr.code !== 'ENOENT') {
      // Cả hai đều hỏng: cất file chính sang chỗ khác trước khi lần ghi tới
      // đè lên, để còn cứu được bằng tay thay vì mất trắng.
      const keep = `${filePath}.corrupt-${Date.now()}`;
      await fs.copyFile(filePath, keep).catch(() => {});
      console.error(`Không đọc được ${path.basename(filePath)} lẫn bản dự phòng; đã giữ bản hỏng ở ${path.basename(keep)}.`);
      // Kể cả khi chưa có .bak: không đánh dấu thì lần ghi tới chép file hỏng
      // thành .bak, để lại một bản dự phòng vô dụng.
      corruptMain.add(filePath);
    }
    return fallback;
  }
}

/** Chờ đồng bộ (chỉ dùng cho vài chục ms khi thử lại rename ở bản sync). */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Bản đồng bộ của "ghi file tạm + fsync + rename" cho file cài đặt và meta
 * checkpoint. Trước đây hai nơi tự viết writeFileSync + renameSync: không
 * fsync (mất điện có thể để lại file rỗng) và không thử lại khi antivirus trên
 * Windows giữ file đích (EPERM/EBUSY), làm lần lưu thất bại.
 *
 * @param {object} [opts]
 * @param {number} [opts.mode] quyền file, ví dụ 0o600 cho file chứa khoá API.
 */
function writeFileAtomicSync(filePath, text, opts = {}) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fsSync.mkdirSync(dir, { recursive: true });
  try {
    const fd = fsSync.openSync(tmp, 'w', opts.mode ?? 0o666);
    try {
      fsSync.writeFileSync(fd, text, 'utf8');
      fsSync.fsyncSync(fd);
    } finally {
      fsSync.closeSync(fd);
    }
    for (let i = 0; ; i++) {
      try {
        fsSync.renameSync(tmp, filePath);
        break;
      } catch (err) {
        if (!TRANSIENT_CODES.has(err.code) || i >= 4) throw err;
        sleepSync(30 * (i + 1));
      }
    }
  } catch (err) {
    try { fsSync.unlinkSync(tmp); } catch { /* không có file tạm */ }
    throw err;
  }
}

/**
 * Xếp hàng các thao tác đọc-sửa-ghi để chúng không giẫm lên nhau.
 *
 * Hai lời gọi addRecord đồng thời đều đọc cùng một ảnh chụp, mỗi bên thêm bản
 * ghi của mình rồi bên ghi sau xoá mất bản ghi của bên kia. Xếp hàng tuần tự
 * là đủ cho quy mô này — vài chục thao tác mỗi lần dịch.
 */
class SerialQueue {
  constructor() {
    this.tail = Promise.resolve();
  }

  run(task) {
    const result = this.tail.then(task, task);
    // Nhánh hàng đợi nuốt lỗi để một thao tác hỏng không chặn các thao tác sau;
    // lỗi thật vẫn nổi lên qua `result` mà nơi gọi nhận được.
    this.tail = result.then(() => { }, () => { });
    return result;
  }
}

/**
 * Khoá nhận diện tài liệu: cùng đường dẫn là cùng một tài liệu, dù dịch lại
 * bao nhiêu lần. Windows (và macOS mặc định) không phân biệt hoa thường nên
 * hạ hết về chữ thường, và thống nhất dấu phân cách để "D:/a.pdf" với
 * "D:\a.pdf" không thành hai. Linux phân biệt hoa thường và "\" là ký tự hợp
 * lệ trong tên file, nên giữ nguyên để Report.pdf và report.pdf không bị gộp.
 */
function documentKeyFor(filePath, platform = process.platform) {
  if (!filePath) return null;
  try {
    const resolved = path.resolve(filePath);
    if (platform !== 'win32' && platform !== 'darwin') return resolved;
    return resolved.replace(/\\/g, '/').toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Khoá idempotency cho một lượt ghi Lịch sử/Thống kê.
 *
 * Khôi phục lần dịch bị đứt ghi Lịch sử + Thống kê rồi mới đánh dấu
 * checkpoint "đã ghi" (historySavedAt). App tắt giữa các bước thì lần khởi
 * động sau gửi lại ĐÚNG dữ liệu cũ, tạo mục và chi phí trùng. Với khoá này
 * HistoryManager/StatsManager nhận ra lượt ghi lặp: bước đã xong thì bỏ qua,
 * bước chưa xong thì hoàn tất — không tạo bản ghi mới.
 *
 * - Nơi gọi truyền `attemptId` (chuỗi) thì dùng nguyên giá trị đó.
 * - Không truyền: chỉ tự suy ra cho bản ghi 'interrupted' có runId (đường khôi
 *   phục, nơi việc gọi lặp xảy ra), từ các số liệu của chính phiên bị đứt —
 *   lặp lại thì giống hệt, hai phiên thật khác nhau gần như không thể trùng
 *   cả token, chi phí, số trang lẫn thời gian chạy tính bằng ms. Các trạng thái
 *   khác (vd. nhiều lần 'retry' cùng chi phí) KHÔNG tự suy để không gộp nhầm.
 */
function attemptKeyFor(rec) {
  if (!rec || typeof rec !== 'object') return null;
  if (typeof rec.attemptId === 'string' && rec.attemptId) return rec.attemptId.slice(0, 200);
  if (rec.status !== 'interrupted' || !rec.runId) return null;
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const sig = JSON.stringify([
    String(rec.runId), rec.inputFile || '', num(rec.pageCount), num(rec.pagesProcessed),
    num(rec.totalTokens), num(rec.costUSD), num(rec.elapsedMs),
  ]);
  return 'auto:' + crypto.createHash('sha1').update(sig).digest('hex');
}

module.exports = { attemptKeyFor, writeJsonAtomic, writeFileAtomic, writeFileAtomicSync, readJsonSafe, SerialQueue, documentKeyFor, TRANSIENT_CODES, withRetry };

const fs = require('fs/promises');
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

    await fs.rename(tmp, filePath);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
  corruptMain.delete(filePath);

  if (opts.purgeBackup) {
    await fs.unlink(backup).catch(err => {
      if (err.code !== 'ENOENT') console.error('Không xoá được bản dự phòng:', err.message);
    });
  }
}

/**
 * Đọc JSON, tự quay về bản dự phòng nếu file chính hỏng.
 * File chưa tồn tại trả về `fallback` — đó là trạng thái bình thường lần đầu chạy.
 */
async function readJsonSafe(filePath, fallback) {
  let mainErr;
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (err) {
    mainErr = err;
  }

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
      if (bakErr.code !== 'ENOENT') corruptMain.add(filePath);
    }
    return fallback;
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
 * bao nhiêu lần. Windows không phân biệt hoa thường nên hạ hết về chữ thường,
 * và thống nhất dấu phân cách để "D:/a.pdf" với "D:\a.pdf" không thành hai.
 */
function documentKeyFor(filePath) {
  if (!filePath) return null;
  try {
    return path.resolve(filePath).replace(/\\/g, '/').toLowerCase();
  } catch {
    return null;
  }
}

module.exports = { writeJsonAtomic, readJsonSafe, SerialQueue, documentKeyFor };

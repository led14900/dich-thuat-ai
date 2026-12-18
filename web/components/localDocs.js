'use client';
/**
 * Bản dịch lưu trong IndexedDB của trình duyệt, tách riêng cho từng tài khoản
 * (mỗi user một database "dichai-u<id>"). Máy chủ xoá bản dịch sau khi lưu xong ở đây.
 * Bản ghi: { id, file_name, kind, mode, target_lang, units, docx: Blob, md: Blob, saved_at }
 */
import { shouldReplaceDoc } from './docRank';

const STORE = 'docs';

function open(userId) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Trình duyệt không hỗ trợ lưu tài liệu (IndexedDB).'));
    // Thiếu mã tài khoản thì không mở: tránh ghi vào database chung "dichai-uundefined" lẫn giữa các tài khoản.
    if (userId === null || userId === undefined || userId === '') return reject(new Error('Thiếu mã tài khoản, hãy tải lại trang.'));
    const r = indexedDB.open(`dichai-u${userId}`, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => db.close(); // tab khác cần nâng cấp: nhường, không chặn
      resolve(db);
    };
    r.onerror = () => reject(r.error || new Error('Không mở được bộ nhớ trình duyệt.'));
    // Tab cũ đang giữ kết nối chặn việc mở: báo lỗi thay vì treo mãi.
    r.onblocked = () => reject(new Error('Bộ nhớ trình duyệt đang bị tab khác giữ, hãy đóng bớt tab của trang này rồi thử lại.'));
  });
}

async function run(userId, mode, fn) {
  const db = await open(userId);
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      // Lúc lỗi của request nổi lên transaction, t.error có thể vẫn là null: lấy lỗi của request,
      // luôn reject bằng Error để nơi gọi đọc được e.message.
      const fail = (ev) => reject(ev?.target?.error || req?.error || t.error || new Error('Bộ nhớ trình duyệt đầy hoặc bị chặn.'));
      t.onerror = fail;
      t.onabort = fail;
    });
  } finally {
    db.close();
  }
}

export const getDoc = (userId, id) => run(userId, 'readonly', s => s.get(Number(id)));
export const putDoc = (userId, doc) => run(userId, 'readwrite', s => s.put({ ...doc, id: Number(doc.id) }));
export const deleteDoc = (userId, id) => run(userId, 'readwrite', s => s.delete(Number(id)));
export const listDocIds = (userId) => run(userId, 'readonly', s => s.getAllKeys()).then(k => new Set(k || []));

/**
 * Lưu bản mới trừ khi bản đang có nhiều trang hơn. Đọc và ghi trong cùng một transaction
 * nên hai tab lưu cùng lúc không ghi đè bản đủ trang bằng bản thiếu trang.
 * → bản thực sự được giữ lại.
 */
export async function putDocIfNewer(userId, doc) {
  const rec = { ...doc, id: Number(doc.id) };
  let kept = rec;
  await run(userId, 'readwrite', s => {
    const g = s.get(rec.id);
    g.onsuccess = () => {
      const cur = g.result;
      // Bản đang có tốt hơn (nhiều phần dịch xong hơn, hoặc bằng nhau mà đã hoàn tất) thì giữ.
      if (!shouldReplaceDoc(cur, rec)) kept = cur;
      else s.put(rec);
    };
    return g;
  });
  return kept;
}

/**
 * Xin trình duyệt đừng tự dọn dữ liệu này khi máy thiếu dung lượng.
 * → true nếu được lưu bền, false nếu bị từ chối, null nếu trình duyệt không hỗ trợ.
 */
export async function askPersist() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}

/** Lưu file về máy (bấm "Tải file Word" khi bản dịch nằm trong trình duyệt). */
export function saveBlob(blob, name) {
  if (!(blob instanceof Blob)) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  // iOS hỏi xác nhận trước khi tải: giữ link đủ lâu để người dùng kịp bấm "Tải về".
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return true;
}

/**
 * Thông tin gọn của mọi bản dịch đã lưu (không kèm Blob và chữ từng trang), dùng cho trang quản lý.
 * Đọc từng bản bằng cursor và chỉ giữ lại metadata: kho lớn không bị nạp cả vào RAM của điện thoại.
 */
export async function listDocMeta(userId) {
  const out = [];
  await run(userId, 'readonly', s => {
    const c = s.openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return;
      const d = cur.value;
      out.push({
        id: d.id, file_name: d.file_name, kind: d.kind, mode: d.mode, target_lang: d.target_lang, saved_at: d.saved_at,
        units: d.units_done ?? d.units?.length, units_total: d.units_total, size: docSize(d),
      });
      cur.continue();
    };
    return c;
  });
  return out;
}
/** Xoá sạch bản dịch đã lưu của tài khoản trên trình duyệt này. */
export const clearDocs = (userId) => run(userId, 'readwrite', s => s.clear());

/** Dung lượng ước tính của một bản ghi: file Word + Markdown + chữ từng trang. */
export function docSize(doc) {
  let n = (doc.docx?.size || 0) + (doc.md?.size || 0);
  for (const u of doc.units || []) n += 2 * ((u.markdown?.length || 0) + (u.sections_json?.length || 0));
  return n;
}

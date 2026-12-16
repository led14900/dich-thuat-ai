'use client';
/**
 * Bản dịch lưu trong IndexedDB của trình duyệt, tách riêng cho từng tài khoản
 * (mỗi user một database "dichai-u<id>"). Máy chủ xoá bản dịch sau khi lưu xong ở đây.
 * Bản ghi: { id, file_name, kind, mode, target_lang, units, docx: Blob, md: Blob, saved_at }
 */
const STORE = 'docs';

function open(userId) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Trình duyệt không hỗ trợ lưu tài liệu (IndexedDB).'));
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
  });
}

async function run(userId, mode, fn) {
  const db = await open(userId);
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Bộ nhớ trình duyệt đầy hoặc bị chặn.'));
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
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** Mọi bản dịch đã lưu của tài khoản (kèm Blob), dùng cho trang quản lý. */
export const listDocs = (userId) => run(userId, 'readonly', s => s.getAll()).then(r => r || []);
/** Xoá sạch bản dịch đã lưu của tài khoản trên trình duyệt này. */
export const clearDocs = (userId) => run(userId, 'readwrite', s => s.clear());

/** Dung lượng ước tính của một bản ghi: file Word + Markdown + chữ từng trang. */
export function docSize(doc) {
  let n = (doc.docx?.size || 0) + (doc.md?.size || 0);
  for (const u of doc.units || []) n += 2 * ((u.markdown?.length || 0) + (u.sections_json?.length || 0));
  return n;
}

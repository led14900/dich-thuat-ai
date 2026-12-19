'use client';
/**
 * Kết quả Thuyết minh video lưu trong IndexedDB của trình duyệt, tách riêng cho từng tài khoản
 * (database "dichai-video-u<id>", riêng với kho tài liệu "dichai-u<id>" để hai bên nâng phiên bản độc lập).
 * Máy chủ xoá kết quả của từng phần ngay sau khi trình duyệt lưu xong ở đây (POST /api/video/:id/ack).
 *
 * Phiên bản 1:
 * - store "videos" (keyPath id): { id, title, source, duration_sec, source_lang, target_lang, voice, ai_voice,
 *   cost_micro, created_at, saved_at, part_seconds, complete, parts: [{ n, start, end, status, saved,
 *   audio|video|voice|bg: 'local'|'remote'|false (thiếu = false, bản cũ không có voice/bg) }], cues: [...] }
 * - store "blobs" (keyPath key = "<id>|<kind>|<part>", index "vid"): { key, vid, kind, part, blob, name }
 *   kind: 'audio' (.m4a thuyết minh đã trộn), 'video' (.mp4 đã ghép), 'voice' (chỉ giọng thuyết minh), 'bg' (nhạc nền),
 *   'original' (file gốc người dùng chọn, part = 0). Thêm kind không đổi cấu trúc store.
 * Đổi cấu trúc thì nâng VERSION và chuyển dữ liệu cũ trong onupgradeneeded, không xoá kho của khách.
 */
export { askPersist, saveBlob } from './localDocs';

const VERSION = 1;
const VIDEOS = 'videos';
const BLOBS = 'blobs';

/** Mã job: số thì giữ số (giống kho tài liệu), còn lại là chuỗi. */
export const videoKey = (id) => (/^\d+$/.test(String(id)) ? Number(id) : String(id));
const blobKey = (id, kind, part = 0) => `${videoKey(id)}|${kind}|${Number(part) || 0}`;

function open(userId) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Trình duyệt không hỗ trợ lưu video (IndexedDB).'));
    if (userId === null || userId === undefined || userId === '') return reject(new Error('Thiếu mã tài khoản, hãy tải lại trang.'));
    const r = indexedDB.open(`dichai-video-u${userId}`, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(VIDEOS)) db.createObjectStore(VIDEOS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS, { keyPath: 'key' }).createIndex('vid', 'vid');
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    r.onerror = () => reject(r.error || new Error('Không mở được bộ nhớ trình duyệt.'));
    r.onblocked = () => reject(new Error('Bộ nhớ trình duyệt đang bị tab khác giữ, hãy đóng bớt tab của trang này rồi thử lại.'));
  });
}

/** Chạy fn(stores) trong một transaction; trả kết quả của request fn trả về (nếu có). */
async function run(userId, names, mode, fn) {
  const db = await open(userId);
  try {
    return await new Promise((resolve, reject) => {
      // readwrite: 'strict' để bản lưu đã xuống đĩa trước khi báo máy chủ xoá (trình duyệt cũ bỏ qua tuỳ chọn).
      const t = mode === 'readwrite' ? db.transaction(names, mode, { durability: 'strict' }) : db.transaction(names, mode);
      const stores = Object.fromEntries([].concat(names).map((n) => [n, t.objectStore(n)]));
      const req = fn(stores);
      t.oncomplete = () => resolve(req?.result);
      const fail = (ev) => reject(ev?.target?.error || req?.error || t.error || new Error('Bộ nhớ trình duyệt đầy hoặc bị chặn.'));
      t.onerror = fail;
      t.onabort = fail;
    });
  } finally {
    db.close();
  }
}

export const getVideo = (userId, id) => run(userId, VIDEOS, 'readonly', (s) => s[VIDEOS].get(videoKey(id)));

/** Sửa bản ghi trong cùng transaction (đọc → sửa → ghi), tránh hai lần lưu phần chồng lên nhau. */
export async function updateVideo(userId, id, patch) {
  let out = null;
  await run(userId, VIDEOS, 'readwrite', (s) => {
    const g = s[VIDEOS].get(videoKey(id));
    g.onsuccess = () => {
      out = patch(g.result || null);
      if (out) s[VIDEOS].put({ ...out, id: videoKey(id) });
    };
    return g;
  });
  return out;
}

export const putBlob = (userId, id, kind, part, blob, name = '') =>
  run(userId, BLOBS, 'readwrite', (s) => s[BLOBS].put({ key: blobKey(id, kind, part), vid: videoKey(id), kind, part: Number(part) || 0, blob, name }));
export const getBlob = (userId, id, kind, part = 0) =>
  run(userId, BLOBS, 'readonly', (s) => s[BLOBS].get(blobKey(id, kind, part))).then((r) => r || null);

/** Danh sách blob của một video, không kèm dữ liệu: [{ kind, part, size, name }]. */
export async function listBlobs(userId, id) {
  const out = [];
  await run(userId, BLOBS, 'readonly', (s) => {
    const c = s[BLOBS].index('vid').openCursor(IDBKeyRange.only(videoKey(id)));
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return;
      const { kind, part, blob, name } = cur.value;
      out.push({ kind, part, size: blob?.size || 0, name });
      cur.continue();
    };
    return c;
  });
  return out;
}

/** Xoá video và mọi file đi kèm trong một transaction. */
export const deleteVideo = (userId, id) => run(userId, [VIDEOS, BLOBS], 'readwrite', (s) => {
  pendingFiles.delete(String(id));
  s[VIDEOS].delete(videoKey(id));
  const c = s[BLOBS].index('vid').openKeyCursor(IDBKeyRange.only(videoKey(id)));
  c.onsuccess = () => { const cur = c.result; if (cur) { s[BLOBS].delete(cur.primaryKey); cur.continue(); } };
  return c;
});

export const clearVideos = (userId) => run(userId, [VIDEOS, BLOBS], 'readwrite', (s) => { pendingFiles.clear(); s[VIDEOS].clear(); return s[BLOBS].clear(); });

/** Thông tin gọn của mọi video đã lưu (không kèm cues/Blob); size = tổng dung lượng file + ước lượng phụ đề. */
export async function listVideoMeta(userId) {
  const out = [];
  const bytes = new Map();
  await run(userId, BLOBS, 'readonly', (s) => {
    // Chỉ đọc kích thước Blob (không đọc nội dung file).
    const c = s[BLOBS].openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return;
      const { vid, blob } = cur.value;
      bytes.set(vid, (bytes.get(vid) || 0) + (blob?.size || 0));
      cur.continue();
    };
    return c;
  });
  await run(userId, VIDEOS, 'readonly', (s) => {
    const c = s[VIDEOS].openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return;
      const v = cur.value;
      out.push({
        id: v.id, title: v.title, source: v.source, duration_sec: v.duration_sec, target_lang: v.target_lang, voice: v.voice,
        cost_micro: v.cost_micro, created_at: v.created_at, saved_at: v.saved_at, complete: !!v.complete, cues: v.cues?.length || 0,
        size: (bytes.get(v.id) || 0) + (v.cues?.length || 0) * 160,
      });
      cur.continue();
    };
    return c;
  });
  return out;
}

/**
 * Còn đủ chỗ lưu thêm `bytes` không (chừa 10% + 50 MB cho trình duyệt).
 * → { ok, free } (free = null nếu trình duyệt không cho biết: coi như đủ, lỗi ghi sẽ báo sau).
 */
export async function roomFor(bytes) {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e || !e.quota) return { ok: true, free: null };
    const free = Math.max(0, e.quota - (e.usage || 0));
    return { ok: free > (Number(bytes) || 0) * 1.1 + 50 * 1024 * 1024, free };
  } catch { return { ok: true, free: null }; }
}

// File gốc người dùng vừa chọn, giữ trong bộ nhớ của tab để trang xem phát được ngay (kể cả khi không lưu vào máy).
// Chỉ giữ vài file gần nhất: tab mở lâu không giữ mãi các file lớn đã gửi.
const pendingFiles = new Map();
export const stashFile = (id, file) => {
  if (!file) return;
  pendingFiles.delete(String(id));
  pendingFiles.set(String(id), file);
  while (pendingFiles.size > 3) pendingFiles.delete(pendingFiles.keys().next().value);
};
export const stashedFile = (id) => pendingFiles.get(String(id)) || null;

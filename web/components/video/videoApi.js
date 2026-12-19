'use client';
/** Gọi API Thuyết minh video (hợp đồng: docs/video/THIET-KE.md). Lỗi luôn là Error có câu ngắn tiếng Việt. */

async function json(r, fallback) {
  const d = await r.json().catch(() => null);
  if (r.ok && d && typeof d === 'object') return d;
  const e = new Error(d?.error || (r.status === 401 ? 'Phiên đăng nhập đã hết, hãy tải lại trang và đăng nhập lại.' : fallback));
  e.status = r.status;
  throw e;
}

export async function estimateVideo({ url, durationSec, voice, sourceLang }, signal) {
  const q = new URLSearchParams();
  if (sourceLang && sourceLang !== 'auto') q.set('sourceLang', sourceLang);
  if (url) q.set('url', url);
  if (durationSec) q.set('durationSec', String(Math.ceil(durationSec)));
  if (voice) q.set('voice', voice);
  return json(await fetch(`/api/video/estimate?${q}`, { cache: 'no-store', signal }), 'Chưa ước tính được giá.');
}

export async function getVideoJob(id, fromPart) {
  const q = Number.isInteger(fromPart) ? `?from_part=${fromPart}` : '';
  return json(await fetch(`/api/video/${encodeURIComponent(id)}${q}`, { cache: 'no-store' }), 'Không tải được video.');
}

export async function listVideoJobs(page = 1, size = 10) {
  return json(await fetch(`/api/video?page=${page}&size=${size}`, { cache: 'no-store' }), 'Không tải được danh sách video.');
}

/** Báo máy chủ đã lưu xong phần `part` để máy chủ xoá kết quả của phần đó. */
export async function ackVideo(id, part) {
  // Số phần sai không được biến thành "xoá hết" (máy chủ chỉ xoá hết khi nhận { all: true }).
  if (!Number.isSafeInteger(part) || part < 0) throw new Error('Phần không hợp lệ.');
  const body = { part };
  return json(await fetch(`/api/video/${encodeURIComponent(id)}/ack`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), 'Chưa báo được máy chủ xoá kết quả.');
}

/** Gửi cách đọc đã duyệt của phần n (Giọng Việt - VieNeu). */
export async function submitReadings(id, part, readings) {
  return json(await fetch(`/api/video/${encodeURIComponent(id)}/readings`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ part, readings }),
  }), 'Chưa gửi được cách đọc.');
}

export async function cancelVideo(id) {
  return json(await fetch(`/api/video/${encodeURIComponent(id)}/cancel`, { method: 'POST' }), 'Không huỷ được.');
}

/** Xoá hết video đã kết thúc (video đang xử lý giữ nguyên). → { ids, kept } */
export async function deleteAllVideoJobs(viewer) {
  return json(await fetch(`/api/video?viewer=${encodeURIComponent(viewer)}`, { method: 'DELETE' }), 'Không xoá được, thử lại sau.');
}

export async function deleteVideoJob(id) {
  // id rỗng thành /api/video/ (chuyển hướng về /api/video = xoá hết): chặn từ đầu.
  if (!/^\d+$/.test(String(id ?? ''))) throw new Error('Video không hợp lệ.');
  const r = await fetch(`/api/video/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (r.status === 404) return { ok: true }; // máy chủ đã không còn: coi như xoá xong
  return json(r, 'Không xoá được, thử lại sau.');
}

/**
 * URL file của phần trên máy chủ. kind: 'audio' (đã trộn) | 'video' (mp4 đã ghép) | 'voice' (chỉ giọng) | 'bg' (nhạc nền).
 */
export const resultUrl = (id, kind, part) => {
  const base = `/api/video/${encodeURIComponent(id)}/${kind === 'video' ? 'media' : 'audio'}?part=${Number(part) || 0}`;
  return kind === 'voice' || kind === 'bg' ? `${base}&track=${kind}` : base;
};

/**
 * Mở tải file kết quả: trả { size, blob() } để kiểm tra dung lượng trước khi đọc hết nội dung.
 */
export async function openResult(id, kind, part) {
  const r = await fetch(resultUrl(id, kind, part), { cache: 'no-store' });
  if (!r.ok) { const e = new Error('Không tải được file kết quả.'); e.status = r.status; throw e; }
  const size = Number(r.headers.get('content-length')) || 0;
  return { size, blob: () => r.blob(), cancel: () => r.body?.cancel?.().catch(() => {}) };
}

/** Dựng file Word chép lời ở máy chủ (không lưu) từ cues gửi lên. */
export async function exportDocx({ cues, mode = 'bilingual', title }) {
  const r = await fetch('/api/video/export', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'docx', mode, title, cues: cues.map(({ start, end, text, translated }) => ({ start, end, text, translated })) }),
  });
  if (!r.ok) await json(r, 'Không tạo được file Word.');
  return r.blob();
}

/** Mã yêu cầu ngẫu nhiên chống gửi lặp. */
export function newRequestId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const a = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('') + Date.now().toString(36);
}

/**
 * Tạo job (multipart) bằng XHR để biết % tải lên. → { promise, abort }.
 */
export function createVideoJob(fd, { onProgress, maxMb } = {}) {
  const x = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    x.open('POST', '/api/video');
    x.timeout = 60 * 60_000; // file vài trăm MB trên mạng yếu
    x.upload.onprogress = (ev) => { if (ev.lengthComputable) onProgress?.(Math.round((ev.loaded / ev.total) * 100)); };
    x.onload = () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch {}
      if (!d || typeof d !== 'object') d = {};
      const ok = x.status >= 200 && x.status < 300;
      if (ok && d.jobId != null) resolve(d);
      else if (ok) reject(new Error('Máy chủ trả kết quả lạ. Xem danh sách video trước khi gửi lại.'));
      else if (d.error) reject(new Error(d.error));
      else if (x.status === 401) reject(new Error('Phiên đăng nhập đã hết, hãy tải lại trang và đăng nhập lại.'));
      else if (x.status === 413) reject(new Error(`File quá lớn${maxMb > 0 ? ` (tối đa ${maxMb} MB)` : ''}.`));
      else reject(new Error(`Không tạo được yêu cầu (mã ${x.status}).`));
    };
    x.onerror = () => reject(new Error('Mất kết nối. Bấm gửi lần nữa để thử lại: video đã gửi sẽ không bị tính hai lần.'));
    x.ontimeout = () => reject(new Error('Tải lên quá lâu nên đã dừng. Bấm gửi lần nữa để thử lại.'));
    x.onabort = () => reject(new Error('Đã dừng tải lên.'));
    x.send(fd);
  });
  return { promise, abort: () => x.abort() };
}

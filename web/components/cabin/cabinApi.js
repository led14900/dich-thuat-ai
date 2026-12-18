'use client';
/**
 * Cấu hình đường dẫn API / WebSocket và các hàm định dạng dùng chung cho Dịch Cabin
 * (cả trang người dùng /app/cabin lẫn tab Quản trị /admin).
 */
import { CABIN_WS_PATH, CABIN_LANGUAGES } from '@/server/cabin/protocol';

const RAW_API_BASE = (process.env.NEXT_PUBLIC_CABIN_API_BASE || '').trim().replace(/\/+$/, '');
const RAW_WS_URL = (process.env.NEXT_PUBLIC_CABIN_WS_URL || '').trim();

/** Trả URL đầy đủ cho API Cabin; mặc định cùng origin nếu không đặt NEXT_PUBLIC_CABIN_API_BASE. */
export function cabinApiUrl(path) {
  const p = path.startsWith('/') ? path : `/${path}`;
  return RAW_API_BASE ? `${RAW_API_BASE}${p}` : p;
}

/** URL WebSocket của Dịch Cabin: ưu tiên NEXT_PUBLIC_CABIN_WS_URL (khi chạy mock), mặc định cùng origin. */
export function cabinWsUrl() {
  if (RAW_WS_URL) return RAW_WS_URL;
  if (typeof window === 'undefined') return CABIN_WS_PATH;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${CABIN_WS_PATH}`;
}

/** Gọi JSON API của Cabin; tự bắt phản hồi không phải JSON (VD bị chuyển sang trang đăng nhập). */
export async function fetchCabinJson(path, opts = {}) {
  const url = cabinApiUrl(path);
  const res = await fetch(url, {
    cache: 'no-store',
    ...opts,
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const isJson = /application\/json/i.test(res.headers.get('content-type') || '');
  const data = (isJson ? await res.json().catch(() => null) : null) || {};
  if (!res.ok) {
    throw new Error(data.error || data.message || `Lỗi máy chủ (mã ${res.status}).`);
  }
  if (!isJson || res.redirected) {
    throw new Error('Máy chủ trả phản hồi lạ, có thể phiên đăng nhập đã hết. Hãy tải lại trang.');
  }
  return data;
}

/** Định dạng thời lượng giây → "02:35" hoặc "1:05:12". */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
}

/** Tên tiếng Việt của ngôn ngữ theo mã BCP-47. */
export function langLabel(code, languages = CABIN_LANGUAGES) {
  if (!code) return '—';
  const found = (languages || CABIN_LANGUAGES).find((item) =>
    Array.isArray(item) ? item[0] === code : item?.code === code
  );
  if (!found) return code;
  return Array.isArray(found) ? found[1] : (found.label || found.name || code);
}

/** Nhãn tiếng Việt cho nguồn âm thanh. */
export function sourceLabel(source) {
  if (source === 'tab') return 'Âm thanh tab';
  if (source === 'mic') return 'Micro';
  return source || '—';
}

/** Nhãn và màu badge cho lý do kết thúc phiên (CABIN_END_REASONS). */
export const END_REASON_META = {
  user: ['Người dùng dừng', 'bg-emerald-50 text-emerald-700'],
  disconnect: ['Mất kết nối', 'bg-slate-100 text-slate-700'],
  unauthorized: ['Chưa đăng nhập', 'bg-red-50 text-red-700'],
  disabled: ['Tính năng tắt', 'bg-slate-100 text-slate-600'],
  insufficient_credit: ['Hết credit', 'bg-amber-50 text-amber-800'],
  busy: ['Quá giới hạn phiên', 'bg-amber-50 text-amber-800'],
  invalid: ['Dữ liệu sai', 'bg-red-50 text-red-700'],
  too_long: ['Đạt giới hạn phút', 'bg-blue-50 text-blue-700'],
  upstream: ['Lỗi kết nối AI', 'bg-red-50 text-red-700'],
  idle: ['Tự dừng do im lặng', 'bg-slate-100 text-slate-700'],
  admin_ended: ['Quản trị dừng', 'bg-amber-50 text-amber-800'],
};

export function endReasonInfo(reason) {
  return END_REASON_META[reason] || [reason || 'Kết thúc', 'bg-slate-100 text-slate-700'];
}

/**
 * Địa chỉ gốc của trang (từ NEXTAUTH_URL), dùng chung cho metadata, robots, sitemap, JSON-LD.
 * Đọc lúc chạy (không cố định lúc build Docker) và không làm sập trang khi biến cấu hình sai
 * (thiếu https://, thừa khoảng trắng, dấu / cuối).
 */
const FALLBACK = 'https://dich.airender.vn';

export function siteUrl() {
  const raw = String(process.env.NEXTAUTH_URL || '').trim().replace(/\/+$/, '');
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
  } catch { /* cấu hình sai: dùng địa chỉ mặc định */ }
  return FALLBACK;
}

/**
 * Địa chỉ gốc của trang (từ NEXTAUTH_URL), dùng chung cho metadata, robots, sitemap, JSON-LD.
 * Đọc lúc chạy (không cố định lúc build Docker). Địa chỉ web có thể đổi nên không ghi sẵn trong mã: biến trống hay sai
 * (thiếu https://) thì tạm dùng localhost và báo ở log, trang vẫn chạy.
 */
const FALLBACK = 'http://localhost:3100';
let warned = process.env.NEXT_PHASE === 'phase-production-build';

export function siteUrl() {
  const raw = String(process.env.NEXTAUTH_URL || '').trim().replace(/\/+$/, '');
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
  } catch { /* cấu hình trống hoặc sai */ }
  if (!warned) {
    warned = true;
    console.warn('[web] NEXTAUTH_URL trống hoặc sai (cần dạng https://ten-mien): đăng nhập và liên kết chia sẻ sẽ không đúng. Sửa trong web/.env.');
  }
  return FALLBACK;
}

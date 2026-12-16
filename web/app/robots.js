import { siteUrl } from '@/components/site';

// Đọc địa chỉ trang lúc chạy: sinh tĩnh lúc build Docker sẽ cố định tên miền mặc định.
export const dynamic = 'force-dynamic';

/** Chỉ cho máy tìm kiếm vào trang công khai; khu vực tài khoản, quản trị, API là riêng tư. */
export default function robots() {
  const SITE = siteUrl();
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/app$', '/app/', '/admin', '/api/'] /* '/app' trơn chặn nhầm cả /apple-icon.png */ }],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}

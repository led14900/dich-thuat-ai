const SITE = (process.env.NEXTAUTH_URL || 'https://dich.airender.vn').replace(/\/+$/, '');

/** Chỉ cho máy tìm kiếm vào trang công khai; khu vực tài khoản, quản trị, API là riêng tư. */
export default function robots() {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/app$', '/app/', '/admin', '/api/'] /* '/app' trơn chặn nhầm cả /apple-icon.png */ }],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}

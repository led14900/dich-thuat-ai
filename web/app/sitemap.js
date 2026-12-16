import { siteUrl } from '@/components/site';

// Đọc địa chỉ trang lúc chạy: sinh tĩnh lúc build Docker sẽ cố định tên miền mặc định.
export const dynamic = 'force-dynamic';

export default function sitemap() {
  const SITE = siteUrl();
  const now = new Date();
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
  ];
}

import { siteUrl } from '@/components/site';

// Đọc địa chỉ trang lúc chạy: sinh tĩnh lúc build Docker sẽ cố định tên miền mặc định.
export const dynamic = 'force-dynamic';

export default function sitemap() {
  const SITE = siteUrl();
  // Ngày nội dung đổi lần cuối (cố định): không báo cho máy tìm kiếm là trang vừa đổi mỗi lần đọc sitemap.
  const now = new Date('2026-12-19');
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE}/dich-tai-lieu`, lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE}/long-tieng-video`, lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE}/dich-cabin`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE}/dich-cabin/chinh-sach-quyen-rieng-tu`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];
}

const SITE = (process.env.NEXTAUTH_URL || 'https://dich.airender.vn').replace(/\/+$/, '');

export default function sitemap() {
  const now = new Date();
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
  ];
}

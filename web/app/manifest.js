import { BRAND } from '@/components/format';

export default function manifest() {
  return {
    name: `${BRAND}: dịch tài liệu, giọng nói, video`,
    short_name: BRAND,
    // id cố định: đổi start_url sau này trình duyệt vẫn coi là cùng một ứng dụng đã cài.
    id: '/app',
    scope: '/',
    description: 'Dịch tài liệu giữ nguyên định dạng, phiên dịch trực tiếp khi họp, lồng tiếng video bằng AI.',
    start_url: '/app',
    display: 'standalone',
    background_color: '#f7f9fc',
    theme_color: '#0b2545',
    lang: 'vi',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

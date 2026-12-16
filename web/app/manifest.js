export default function manifest() {
  return {
    name: 'Dịch AI — Dịch tài liệu bằng AI',
    short_name: 'Dịch AI',
    description: 'Dịch PDF, Word, ảnh chụp tài liệu bằng AI, giữ nguyên định dạng.',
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

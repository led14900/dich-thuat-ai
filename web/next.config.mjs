/** @type {import('next').NextConfig} */
// Mã phiên bản của lần build: trình duyệt đang mở trang cũ so với máy chủ để biết đã có bản mới.
// next build đọc file này ở nhiều tiến trình (máy chủ, trình duyệt); mỗi lần gọi Date.now() lại ra số khác
// khiến trang báo "vừa cập nhật" dù không có bản mới. Ghi vào process.env ngay lần đầu để các tiến trình con
// (kế thừa biến môi trường) dùng chung một số.
if (!process.env.APP_VERSION) process.env.APP_VERSION = String(Date.now());
const APP_VERSION = process.env.APP_VERSION;

const nextConfig = {
  env: { APP_VERSION },
  // Code server dùng CommonJS + node:sqlite; để Node tự require, không bundle.
  serverExternalPackages: ['mammoth'],
  poweredByHeader: false,
  // Next 15 mặc định đẩy thẻ <meta> (description, og…) xuống sau <body> cho trình duyệt thường; công cụ đo như
  // PageSpeed Insights khi đó báo "thiếu meta description". Metadata ở đây rẻ (không gọi mạng), nên luôn đặt trong <head>.
  htmlLimitedBots: /.*/,
  // Header bảo mật cơ bản: không cho nhúng trang vào iframe (chống clickjacking trang nạp tiền),
  // trình duyệt không tự đoán kiểu file tải về, không gửi đường dẫn đầy đủ sang trang khác.
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    }];
  },
  experimental: {
    // CSS (~13 KB) nhúng thẳng vào HTML: bỏ một lượt tải chặn hiển thị, chữ trang chủ hiện sớm hơn trên 4G.
    inlineCss: true,
    // Trang dựng sẵn làm mới trong bộ nhớ: container chạy bằng user node, không ghi được vào .next.
    isrFlushToDisk: false,
  },
};
export default nextConfig;

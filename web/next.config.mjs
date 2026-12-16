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
  experimental: {
    serverActions: { bodySizeLimit: '60mb' },
  },
};
export default nextConfig;

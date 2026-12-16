/** @type {import('next').NextConfig} */
// Mã phiên bản của lần build: trình duyệt đang mở trang cũ so với máy chủ để biết đã có bản mới.
const APP_VERSION = process.env.APP_VERSION || String(Date.now());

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

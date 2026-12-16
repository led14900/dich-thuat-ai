/** @type {import('next').NextConfig} */
const nextConfig = {
  // Code server dùng CommonJS + node:sqlite; để Node tự require, không bundle.
  serverExternalPackages: ['mammoth'],
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: '60mb' },
  },
};
export default nextConfig;

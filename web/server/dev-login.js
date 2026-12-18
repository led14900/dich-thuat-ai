/**
 * Đăng nhập thử bằng email — chỉ khi DEV_LOGIN=1 VÀ site chạy ở localhost.
 * Tách riêng (không kèm next-auth) để server.js dùng được trước khi Next khởi tạo.
 */
function devLoginUrl() {
  if (process.env.DEV_LOGIN !== '1') return null;
  // So đúng tên máy sau khi phân tích URL: "http://localhost.evil.com" không được tính là localhost.
  try {
    const u = new URL(process.env.NEXTAUTH_URL || '');
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

function devLoginEnabled() {
  return devLoginUrl() !== null;
}

/**
 * Địa chỉ web phải nghe: có đăng nhập thử thì chỉ nghe loopback, để máy khác trong mạng LAN
 * không gọi được /api/auth/callback/dev bằng email bất kỳ. Không thì undefined (mọi giao diện, như cũ).
 */
function listenHost() {
  const u = devLoginUrl();
  if (!u) return undefined;
  return u.hostname === '[::1]' ? '::1' : '127.0.0.1';
}

module.exports = { devLoginEnabled, listenHost };

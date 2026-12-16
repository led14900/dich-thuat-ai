const GoogleProvider = require('next-auth/providers/google').default;
const CredentialsProvider = require('next-auth/providers/credentials').default;
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { upsertUserOnLogin, getUserByEmail, isAdminEmail } = require('./billing');
const { DATA_DIR } = require('./db');

/**
 * Khoá ký phiên đăng nhập. Không đặt NEXTAUTH_SECRET thì tự sinh một lần và
 * lưu cạnh database, để khởi động lại không làm mọi người bị đăng xuất.
 */
function authSecret() {
  if (process.env.NEXTAUTH_SECRET) return process.env.NEXTAUTH_SECRET;
  const file = path.join(DATA_DIR, '.nextauth-secret');
  try {
    const s = fs.readFileSync(file, 'utf8').trim();
    if (s) return s;
  } catch {}
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const secret = crypto.randomBytes(32).toString('base64');
  try {
    // 'wx': hai tiến trình cùng khởi động lần đầu thì chỉ một bên ghi, bên kia đọc lại khoá đó.
    fs.writeFileSync(file, secret, { mode: 0o600, flag: 'wx' });
    return secret;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const s = fs.readFileSync(file, 'utf8').trim();
    if (s) return s;
    fs.writeFileSync(file, secret, { mode: 0o600 }); // file rỗng (ghi dở lần trước): ghi lại
    return secret;
  }
}

/** Đăng nhập thử bằng email — chỉ khi DEV_LOGIN=1 VÀ site chạy ở localhost. */
function devLoginEnabled() {
  if (process.env.DEV_LOGIN !== '1') return false;
  // So đúng tên máy sau khi phân tích URL: "http://localhost.evil.com" không được tính là localhost.
  try {
    const u = new URL(process.env.NEXTAUTH_URL || '');
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

const providers = [];
if (process.env.GOOGLE_CLIENT_ID) {
  providers.push(GoogleProvider({
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  }));
}
if (devLoginEnabled()) {
  providers.push(CredentialsProvider({
    id: 'dev',
    name: 'Dev',
    credentials: { email: { label: 'Email', type: 'email' } },
    async authorize(c) {
      const email = String(c?.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+$/.test(email)) return null;
      return { id: email, email, name: email.split('@')[0] };
    },
  }));
}

const authOptions = {
  secret: authSecret(),
  providers,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 3600 },
  // Lỗi đăng nhập (VD từ chối quyền) quay về /login?error=... thay vì trang lỗi mặc định tiếng Anh.
  pages: { signIn: '/login', error: '/login' },
  callbacks: {
    async signIn({ user, account, profile }) {
      // Google luôn gửi email_verified; thiếu hoặc false đều từ chối.
      if (account?.provider === 'google' && profile?.email_verified !== true) return false;
      if (!user?.email) return false;
      const u = upsertUserOnLogin({ email: user.email, name: user.name, image: user.image });
      return !u.is_blocked;
    },
    async session({ session }) {
      if (session?.user?.email) {
        const u = getUserByEmail(session.user.email);
        session.user.id = u?.id;
        session.user.isAdmin = isAdminEmail(session.user.email);
      }
      return session;
    },
  },
};

module.exports = { authOptions, devLoginEnabled };

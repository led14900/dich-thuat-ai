const GoogleProvider = require('next-auth/providers/google').default;
const CredentialsProvider = require('next-auth/providers/credentials').default;
const { upsertUserOnLogin, getUserByEmail, isAdminEmail } = require('./billing');

/** Đăng nhập thử bằng email — chỉ khi DEV_LOGIN=1 VÀ site chạy ở localhost. */
function devLoginEnabled() {
  return process.env.DEV_LOGIN === '1' && /^http:\/\/(localhost|127\.0\.0\.1)/.test(process.env.NEXTAUTH_URL || '');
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
  providers,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 3600 },
  pages: { signIn: '/login' },
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === 'google' && profile?.email_verified === false) return false;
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

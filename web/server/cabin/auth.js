const { getToken } = require('next-auth/jwt');
const { NextRequest } = require('next/server');
const { authOptions } = require('../auth');
const { getUserByEmail } = require('../billing');

/** Upgrade là IncomingMessage, chưa có req.cookies của Next và không qua middleware. */
async function cabinUser(req, dev) {
  const origin = new URL(process.env.NEXTAUTH_URL).origin;
  if (req.headers.origin !== origin && !(dev && req.headers.origin === 'http://localhost:3100')) return null;
  if (!req.headers.cookie) return null;
  // Chỉ truyền cookie (kể cả cookie nhiều phần), không cho getToken dùng Bearer thay đăng nhập.
  const token = await getToken({
    req: new NextRequest(origin, { headers: { cookie: req.headers.cookie } }),
    secret: authOptions.secret,
  });
  if (typeof token?.email !== 'string') return null;
  const user = getUserByEmail(token.email);
  return user && !user.is_blocked ? user : null;
}

module.exports = { cabinUser };

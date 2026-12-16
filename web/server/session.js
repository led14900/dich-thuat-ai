const { getServerSession } = require('next-auth');
const { authOptions } = require('./auth');
const { getUserByEmail, isAdminEmail } = require('./billing');

/** User hiện tại (dòng DB) hoặc null. */
async function currentUser() {
  const s = await getServerSession(authOptions);
  if (!s?.user?.email) return null;
  const u = getUserByEmail(s.user.email);
  if (!u || u.is_blocked) return null;
  return { ...u, isAdmin: isAdminEmail(u.email) };
}

function json(data, status = 200) {
  return Response.json(data, { status });
}

async function requireUser() {
  const u = await currentUser();
  if (!u) throw json({ error: 'Vui lòng đăng nhập' }, 401);
  return u;
}

async function requireAdmin() {
  const u = await requireUser();
  if (!u.isAdmin) throw json({ error: 'Không có quyền' }, 403);
  return u;
}

/** Bọc route handler: Response bị ném ra (401/403) trả thẳng, lỗi khác thành 500/400. */
function handler(fn) {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof Response) return err;
      if (err?.name === 'UserError' || err?.constructor?.name === 'UserError') return json({ error: err.message }, 400);
      console.error(err);
      // Không trả err.message cho trình duyệt: có thể chứa câu SQL, đường dẫn trên máy chủ.
      return json({ error: 'Lỗi máy chủ, vui lòng thử lại.' }, 500);
    }
  };
}

module.exports = { currentUser, requireUser, requireAdmin, handler, json };

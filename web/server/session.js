const { getServerSession } = require('next-auth');
const { authOptions } = require('./auth');
const { getUserByEmail, isAdminEmail } = require('./billing');

/** User của phiên đăng nhập (dòng DB, kể cả tài khoản bị khoá) hoặc null. */
async function sessionUser() {
  const s = await getServerSession(authOptions);
  if (!s?.user?.email) return null;
  const u = getUserByEmail(s.user.email);
  return u ? { ...u, isAdmin: isAdminEmail(u.email) } : null;
}

/** User hiện tại (dòng DB) hoặc null; tài khoản bị khoá coi như chưa đăng nhập (dùng cho các trang). */
async function currentUser() {
  const u = await sessionUser();
  return u && !u.is_blocked ? u : null;
}

function json(data, status = 200) {
  return Response.json(data, { status });
}

async function requireUser() {
  const u = await sessionUser();
  if (!u) throw json({ error: 'Vui lòng đăng nhập' }, 401);
  // 403 kèm lý do thay vì 401: khách bị khoá không bị đẩy vòng vòng về trang đăng nhập mà không hiểu vì sao.
  if (u.is_blocked) throw json({ error: 'Tài khoản đang bị khoá.' }, 403);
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

/**
 * Đọc body JSON, dừng ngay khi vượt maxBytes (kể cả khi thiếu Content-Length): ném 413.
 * JSON hỏng hoặc rỗng → null.
 */
async function readJson(req, maxBytes) {
  const tooBig = () => json({ error: 'Dữ liệu quá lớn.' }, 413);
  if (Number(req.headers.get('content-length')) > maxBytes) throw tooBig();
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { reader.cancel().catch(() => {}); throw tooBig(); }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

/** Số nguyên không âm từ JSON: chỉ nhận số hoặc chuỗi toàn chữ số (false, '', [] không thành 0). */
function intParam(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return Number(v);
  return null;
}

module.exports = { currentUser, requireUser, requireAdmin, handler, json, readJson, intParam };

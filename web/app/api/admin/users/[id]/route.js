import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { adminAdjust, fromCredit } from '@/server/billing';
import { pageArgs, ledgerHistory } from '@/server/paging';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req, { params }) => {
  await requireAdmin();
  const { id } = await params;
  const args = pageArgs(req, { size: 20 });
  // Giao dịch thường từng dòng, phí dịch gộp theo tài liệu; phân trang trong SQL.
  const { rows, total } = ledgerHistory(getDb(), Number(id), args);
  const ledger = rows.map(r => ({ ...r, id: r.kind === 'charge' ? `job-${r.job_id}` : r.sort_id }));
  return json({ ledger, total, page: args.page, size: args.size });
});

/** body: { action: 'adjust', credit: 5, note } | { action: 'block' | 'unblock' } */
export const POST = handler(async (req, { params }) => {
  const admin = await requireAdmin();
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  if (body.action === 'adjust') {
    // Chỉ nhận số (hoặc chuỗi số): Number(true) = 1, Number([5]) = 5 sẽ thành điều chỉnh ngoài ý muốn.
    const raw = body.credit;
    const okType = (typeof raw === 'number' && Number.isFinite(raw)) || (typeof raw === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(raw));
    const amount = okType ? fromCredit(raw) : NaN;
    if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 1e12) return json({ error: 'Số credit không hợp lệ' }, 400);
    try {
      const balance = adminAdjust(Number(id), amount, String(body.note || '').slice(0, 300), admin.email, body.opId ? String(body.opId) : null);
      return json({ ok: true, balance_micro: balance });
    } catch (err) {
      return json({ error: err.message }, 400);
    }
  }
  if (body.action === 'block' || body.action === 'unblock') {
    // Không cho tự khoá chính mình (đăng nhập bị chặn thì không ai mở lại được trên giao diện).
    if (body.action === 'block' && Number(id) === Number(admin.id)) return json({ error: 'Không thể tự khoá tài khoản của mình.' }, 400);
    getDb().prepare('UPDATE users SET is_blocked = ? WHERE id = ?').run(body.action === 'block' ? 1 : 0, Number(id));
    return json({ ok: true });
  }
  return json({ error: 'Hành động không hợp lệ' }, 400);
});

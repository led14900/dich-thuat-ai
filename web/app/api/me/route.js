import { handler, requireUser, json } from '@/server/session';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  const u = await requireUser();
  const ledger = getDb().prepare(
    `SELECT kind, job_id, note, created_at, amount_micro, balance_after_micro FROM ledger
     WHERE user_id = ? AND kind != 'charge' ORDER BY id DESC LIMIT 100`
  ).all(u.id);
  // Trang Credit hỏi API này mỗi 4 giây khi đang hiện QR (Topup.js chỉ cần các dòng nạp tiền mới).
  // Lịch sử phí dịch gộp theo tài liệu đã có ở /api/me/history (phân trang), không tính lại ở đây.
  return json({
    user: { id: u.id, email: u.email, name: u.name, image: u.image, isAdmin: u.isAdmin, balance_micro: u.balance_micro },
    ledger,
  });
});

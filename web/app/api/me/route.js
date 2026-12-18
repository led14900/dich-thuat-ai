import { handler, requireUser, json } from '@/server/session';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  const u = await requireUser();
  // Trang Credit gọi lại API này khi có tiền về để cập nhật số dư. Lịch sử giao dịch ở /api/me/history.
  return json({
    user: { id: u.id, email: u.email, name: u.name, image: u.image, isAdmin: u.isAdmin, balance_micro: u.balance_micro },
  });
});

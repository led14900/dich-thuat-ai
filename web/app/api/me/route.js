import { currentUser, handler, requireUser, json } from '@/server/session';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  // optional=1: trang giới thiệu hỏi khách đã đăng nhập chưa; chưa thì trả user null, không báo lỗi.
  const optional = new URL(req.url).searchParams.has('optional');
  const u = optional ? await currentUser() : await requireUser();
  if (!u) return json({ user: null });
  // Trang Credit gọi lại API này khi có tiền về để cập nhật số dư. Lịch sử giao dịch ở /api/me/history.
  return json({
    user: { id: u.id, email: u.email, name: u.name, image: u.image, isAdmin: u.isAdmin, balance_micro: u.balance_micro },
  });
});

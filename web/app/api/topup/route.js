import { handler, requireUser, json } from '@/server/session';
import { topupInfo, qrUrl, createTopupRequest, topupStatus } from '@/server/payments';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  const u = await requireUser();
  const info = topupInfo(u.id);
  const sp = new URL(req.url).searchParams;
  if (!info.enabled) return json({ ...info });
  // Trang nạp hỏi trạng thái của đúng mã QR đang hiện (xem payments.topupStatus).
  if (sp.has('request')) {
    const st = topupStatus(u.id, Number(sp.get('request')) || 0);
    return st ? json(st) : json({ error: 'Không tìm thấy mã nạp' }, 404);
  }
  if (sp.has('amount')) {
    const amount = Math.round(Number(sp.get('amount')));
    if (!Number.isFinite(amount) || amount <= 0) return json({ error: 'Số tiền không hợp lệ' }, 400);
    if (amount < info.min_vnd) return json({ error: `Số tiền tối thiểu ${info.min_vnd.toLocaleString('vi-VN')}đ` }, 400);
    if (amount > 500_000_000) return json({ error: 'Số tiền quá lớn' }, 400);
    // Chốt tỷ giá cho mã QR này: số credit báo ở đây là số được cộng khi tiền về đúng số tiền.
    const quote = createTopupRequest(u.id, amount);
    return json({ ...info, vnd_per_credit: quote.vnd_per_credit, amount, qr: qrUrl(info, amount),
      credit: amount / quote.vnd_per_credit, request_id: quote.id,
      // Tạo lại QR cùng số tiền thì dùng lại yêu cầu cũ: khoản khác đã về từ trước không được báo như tiền mới.
      other_micro: topupStatus(u.id, quote.id)?.other_micro || 0 });
  }
  return json(info);
});

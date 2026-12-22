import { handler, requireUser, json, readJson } from '@/server/session';
import { topupInfo, qrUrl, createTopupRequest, topupStatus, transferContent } from '@/server/payments';

export const dynamic = 'force-dynamic';

/** Thông tin nạp tiền; kèm ?request=<id> thì trả trạng thái của đúng mã QR đó (xem payments.topupStatus). Chỉ đọc. */
export const GET = handler(async (req) => {
  const u = await requireUser();
  const info = topupInfo(u.id);
  const sp = new URL(req.url).searchParams;
  if (!info.enabled || !sp.has('request')) return json(info);
  const st = topupStatus(u.id, Number(sp.get('request')) || 0);
  return st ? json(st) : json({ error: 'Không tìm thấy mã nạp' }, 404);
});

/** Tạo mã QR cho { amount } đồng. */
export const POST = handler(async (req) => {
  const u = await requireUser();
  const base = topupInfo(u.id);
  if (!base.enabled) return json({ error: 'Nạp tiền tự động đang tắt.' }, 400);
  const raw = (await readJson(req, 1000))?.amount;
  const amount = typeof raw === 'number' || typeof raw === 'string' ? Math.round(Number(raw)) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return json({ error: 'Số tiền không hợp lệ' }, 400);
  if (amount < base.min_vnd) return json({ error: `Số tiền tối thiểu ${base.min_vnd.toLocaleString('vi-VN')}đ` }, 400);
  if (amount > 500_000_000) return json({ error: 'Số tiền quá lớn' }, 400);
  // Chốt tỷ giá cho mã QR này: số credit báo ở đây là số được cộng khi tiền về đúng số tiền.
  const quote = createTopupRequest(u.id, amount);
  const info = { ...base, code: transferContent(u.id, quote) };
  return json({ ...info, vnd_per_credit: quote.vnd_per_credit, amount, qr: qrUrl(info, amount),
    credit: amount / quote.vnd_per_credit, request_id: quote.id,
    // Tạo lại QR cùng số tiền thì dùng lại yêu cầu cũ: khoản khác đã về từ trước không được báo như tiền mới.
    other_micro: topupStatus(u.id, quote.id)?.other_micro || 0 });
});

import { handler, requireUser, json } from '@/server/session';
import { topupInfo, qrUrl } from '@/server/payments';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  const u = await requireUser();
  const info = topupInfo(u.id);
  const sp = new URL(req.url).searchParams;
  if (!info.enabled) return json({ ...info });
  if (sp.has('amount')) {
    const amount = Math.round(Number(sp.get('amount')));
    if (!Number.isFinite(amount) || amount <= 0) return json({ error: 'Số tiền không hợp lệ' }, 400);
    if (amount < info.min_vnd) return json({ error: `Số tiền tối thiểu ${info.min_vnd.toLocaleString('vi-VN')}đ` }, 400);
    if (amount > 500_000_000) return json({ error: 'Số tiền quá lớn' }, 400);
    return json({ ...info, amount, qr: qrUrl(info, amount), credit: amount / info.vnd_per_credit });
  }
  return json(info);
});

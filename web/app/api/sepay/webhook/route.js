import { checkWebhookAuth, handleSepayWebhook } from '@/server/payments';

export const dynamic = 'force-dynamic';

/** Webhook SePay. Trả {"success": true} khi đã ghi nhận (kể cả gửi lặp) để SePay không gửi lại. */
export async function POST(req) {
  if (!checkWebhookAuth(req.headers.get('authorization'))) {
    return Response.json({ success: false, error: 'unauthorized' }, { status: 401 });
  }
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ success: false, error: 'invalid json' }, { status: 400 });
  }
  // JSON hợp lệ nhưng không phải object (null, mảng, chuỗi): không đọc body.id được.
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ success: false, error: 'invalid payload' }, { status: 400 });
  }
  try {
    const r = handleSepayWebhook(body);
    // Không ghi nội dung chuyển khoản vào log container (có tên, ghi chú của khách); chi tiết đã nằm trong bảng payments.
    console.log('[sepay]', body.id, body.transferAmount, '→', r.status);
    return Response.json({ success: true, ...r });
  } catch (err) {
    console.error('[sepay] lỗi', err);
    return Response.json({ success: false, error: 'server error' }, { status: 500 });
  }
}

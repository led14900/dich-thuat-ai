import { revalidatePath } from 'next/cache';
import { handler, requireAdmin, json } from '@/server/session';
import { pageArgs } from '@/server/paging';
import { cabinSettings, updateSettings } from '@/server/cabin/settings';
import { liveModels, TEXT_TOKENS_PER_MIN } from '@/server/cabin/live-models';
import { getDb } from '@/server/db';
import { activeSessions, history } from '@/server/cabin/sessions';

export const dynamic = 'force-dynamic';

export const GET = handler(async req => {
  await requireAdmin();
  // Không chặn xem/dừng phiên nếu ProxyAI đang mất kết nối.
  // Chỉ model Cabin dùng được: hội thoại (phiên dịch có giọng đọc) và chép lời (phụ đề âm thanh tab).
  const models = (await liveModels().catch(() => []))
    .filter(m => m.kind === 'conversation' || m.kind === 'transcribe')
    .map(({ id, kind, usd_per_minute, stage, thinking_levels, options }) => ({
      id, kind, usd_per_minute, stage, thinking_levels, voices: options?.voices?.length || 0,
    }));
  // Model chữ đã có giá, để dịch từng đoạn phụ đề.
  const text_models = getDb().prepare(`SELECT id, label, input_price_per_m, output_price_per_m FROM models
    WHERE input_price_per_m > 0 AND output_price_per_m > 0 ORDER BY sort_order, id`).all();
  return json({
    settings: cabinSettings(), models, text_models, text_tokens_per_min: TEXT_TOKENS_PER_MIN, active: activeSessions(), recent: history(pageArgs(req)),
  });
});

export const PUT = handler(async req => {
  await requireAdmin();
  const body = await req.json().catch(() => null);
  const error = await updateSettings(body?.settings ?? body);
  if (error) return json({ error }, 400);
  revalidatePath('/', 'layout');
  return json({ ok: true, settings: cabinSettings() });
});

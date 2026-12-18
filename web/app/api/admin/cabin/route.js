import { handler, requireAdmin, json } from '@/server/session';
import { pageArgs } from '@/server/paging';
import { cabinSettings, updateSettings } from '@/server/cabin/settings';
import { liveModels } from '@/server/cabin/live-models';
import { activeSessions, history } from '@/server/cabin/sessions';

export const dynamic = 'force-dynamic';

export const GET = handler(async req => {
  await requireAdmin();
  // Không chặn xem/dừng phiên nếu ProxyAI đang mất kết nối.
  // Chỉ model Cabin dùng được (hội thoại, làm phiên dịch); bỏ model dịch đồng thời và chép lời.
  const models = (await liveModels().catch(() => []))
    .filter(m => m.kind === 'conversation')
    .map(({ id, kind, usd_per_minute, stage, thinking_levels, options }) => ({
      id, kind, usd_per_minute, stage, thinking_levels, voices: options?.voices?.length || 0,
    }));
  return json({
    settings: cabinSettings(), models, active: activeSessions(), recent: history(pageArgs(req)),
  });
});

export const PUT = handler(async req => {
  await requireAdmin();
  const body = await req.json().catch(() => null);
  const error = await updateSettings(body?.settings ?? body);
  return error ? json({ error }, 400) : json({ ok: true, settings: cabinSettings() });
});

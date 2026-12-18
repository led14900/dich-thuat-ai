import { handler, requireAdmin, json } from '@/server/session';
import { pageArgs } from '@/server/paging';
import { cabinSettings, updateSettings } from '@/server/cabin/settings';
import { liveModels } from '@/server/cabin/live-models';
import { activeSessions, history } from '@/server/cabin/sessions';

export const dynamic = 'force-dynamic';

export const GET = handler(async req => {
  await requireAdmin();
  // Không chặn xem/dừng phiên nếu ProxyAI đang mất kết nối.
  const models = await liveModels().catch(() => []);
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

import { handler, requireUser, json } from '@/server/session';
import { cabinSettings } from '@/server/cabin/settings';
import { liveModels, quote } from '@/server/cabin/live-models';
import { CABIN_LANGUAGES } from '@/server/cabin/protocol';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const user = await requireUser();
  const settings = cabinSettings();
  const enabled = settings.cabin_enabled === '1';
  const models = enabled ? await liveModels().catch(() => []) : [];
  const offer = quote(models, settings);
  if (enabled && !offer) {
    return json({ code: 'upstream', error: 'Chưa lấy được giá Dịch Cabin. Vui lòng thử lại.' }, 503);
  }
  return json({
    enabled, languages: offer?.languages ?? CABIN_LANGUAGES, voices: offer?.voices ?? [],
    credit_micro_per_min: offer?.credit_micro_per_min ?? null,
    balance_micro: user.balance_micro, max_minutes: Number(settings.cabin_max_minutes),
  });
});

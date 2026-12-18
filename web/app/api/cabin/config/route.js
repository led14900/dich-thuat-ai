import { handler, requireUser, json } from '@/server/session';
import { cabinSettings } from '@/server/cabin/settings';
import { liveModels, quote, quoteTab } from '@/server/cabin/live-models';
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
  // Âm thanh tab kiểu phụ đề trực tiếp có giá và danh sách ngôn ngữ riêng; null = tab chạy như micro.
  const tab = enabled ? quoteTab(models, settings) : null;
  return json({
    enabled, tab: tab && { pipeline: 'subtitle', credit_micro_per_min: tab.credit_micro_per_min, languages: tab.languages },
    languages: offer?.languages ?? CABIN_LANGUAGES, voices: offer?.voices ?? [],
    credit_micro_per_min: offer?.credit_micro_per_min ?? null,
    balance_micro: user.balance_micro, max_minutes: Number(settings.cabin_max_minutes),
    // Tab mở từ trước có thể đang dùng kho lịch sử (IndexedDB) của tài khoản khác nếu vừa đổi tài khoản.
    viewer_id: user.id,
  });
});

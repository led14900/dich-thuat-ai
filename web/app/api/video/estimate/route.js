import { handler, requireUser, json } from '@/server/session';
import { estimate, VideoError } from '@/server/video';

export const dynamic = 'force-dynamic';

/** Báo giá: ?url=… (đọc thông tin YouTube) hoặc ?durationSec=…; kèm &voice=none|browser|ai|vieneu&sourceLang=… */
export const GET = handler(async (req) => {
  await requireUser();
  const sp = new URL(req.url).searchParams;
  try {
    return json(await estimate({
      url: sp.get('url') || '', durationSec: sp.get('durationSec'), voice: sp.get('voice') || 'none', sourceLang: sp.get('sourceLang') || 'auto',
    }));
  } catch (e) {
    if (e instanceof VideoError) return json({ error: e.message }, e.status);
    throw e;
  }
});

import { handler, requireAdmin, json } from '@/server/session';
import { stopSession } from '@/server/cabin/sessions';

export const dynamic = 'force-dynamic';

export const DELETE = handler(async (_req, ctx) => {
  await requireAdmin();
  const { id } = await ctx.params;
  if (!stopSession(id)) return json({ error: 'Phiên không còn hoạt động.' }, 404);
  return json({ ok: true });
});

import { handler, requireAdmin, json } from '@/server/session';
import { listModels, saveModel, deleteModel } from '@/server/billing';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  await requireAdmin();
  return json({ models: listModels() });
});

export const POST = handler(async (req) => {
  await requireAdmin();
  const m = await req.json();
  try {
    saveModel(m);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
  return json({ ok: true, models: listModels() });
});

export const DELETE = handler(async (req) => {
  await requireAdmin();
  deleteModel(new URL(req.url).searchParams.get('id'));
  return json({ ok: true, models: listModels() });
});

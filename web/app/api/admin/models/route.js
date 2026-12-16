import { handler, requireAdmin, json } from '@/server/session';
import { listModels, saveModel, deleteModel } from '@/server/billing';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  await requireAdmin();
  return json({ models: listModels() });
});

export const POST = handler(async (req) => {
  await requireAdmin();
  const m = await req.json().catch(() => null);
  if (!m || typeof m !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  try {
    saveModel(m);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
  return json({ ok: true, models: listModels() });
});

export const DELETE = handler(async (req) => {
  await requireAdmin();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return json({ error: 'Thiếu Model ID' }, 400);
  try {
    deleteModel(id);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
  return json({ ok: true, models: listModels() });
});

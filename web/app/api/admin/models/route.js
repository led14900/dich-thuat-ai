import { revalidatePath } from 'next/cache';
import { handler, requireAdmin, json } from '@/server/session';
import { listModels, saveModel, deleteModel, estimateMicro } from '@/server/billing';
import { getDb } from '@/server/db';

/** Model kèm giá ước tính mỗi trang và mức dùng 30 ngày của tài liệu (cho tab Model & giá); video tính riêng. */
function withStats() {
  const usage = Object.fromEntries(getDb().prepare(
    `SELECT model_id, COUNT(*) AS jobs, COALESCE(SUM(units_done), 0) AS units, COALESCE(SUM(cost_micro), 0) AS cost_micro
     FROM jobs WHERE created_at >= datetime('now', '-30 days') AND kind != 'video' GROUP BY model_id`
  ).all().map(r => [r.model_id, r]));
  return listModels().map(m => ({
    ...m,
    page_micro: m.input_price_per_m > 0 || m.output_price_per_m > 0 ? estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }) : 0,
    usage: usage[m.id] || { jobs: 0, units: 0, cost_micro: 0 },
  }));
}

/** Video 30 ngày: gồm cả chép lời và giọng đọc nên không gán vào model dịch chữ. */
function videoUsage() {
  return getDb().prepare(
    `SELECT COUNT(*) AS jobs, COALESCE(SUM(cost_micro), 0) AS cost_micro
     FROM jobs WHERE created_at >= datetime('now', '-30 days') AND kind = 'video'`
  ).get();
}

const stats = () => ({ models: withStats(), video: videoUsage() });

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  await requireAdmin();
  return json(stats());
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
  revalidatePath('/', 'layout');
  return json({ ok: true, ...stats() });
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
  revalidatePath('/', 'layout');
  return json({ ok: true, ...stats() });
});

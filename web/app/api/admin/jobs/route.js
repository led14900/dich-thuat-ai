import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  await requireAdmin();
  const jobs = getDb().prepare(
    `SELECT j.id, u.email, j.kind, j.status, j.file_name, j.model_id, j.units_total, j.units_done,
       j.input_tokens, j.output_tokens, j.cost_micro, j.error, j.created_at
     FROM jobs j JOIN users u ON u.id = j.user_id ORDER BY j.id DESC LIMIT 200`
  ).all();
  return json({ jobs });
});

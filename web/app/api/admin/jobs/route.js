import { handler, requireAdmin, json } from '@/server/session';
import { getDb, VN_TODAY } from '@/server/db';
import { searchPattern } from '@/server/admin';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

const STATUS_FILTER = {
  all: '',
  active: "j.status IN ('queued', 'running')",
  done: "j.status = 'done'",
  failed: "j.status = 'failed'",
  out_of_credit: "j.status = 'out_of_credit'",
  cancelled: "j.status = 'cancelled'",
};

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  const sp = new URL(req.url).searchParams;
  const like = searchPattern(sp.get('q'));
  const conds = [];
  const st = STATUS_FILTER[sp.get('status')] ?? '';
  if (st) conds.push(st);
  if (like) conds.push("(ulower(u.email) LIKE :q ESCAPE '\\' OR ulower(COALESCE(j.file_name, '')) LIKE :q ESCAPE '\\')");
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const params = like ? { q: like } : {};
  const db = getDb();
  const jobs = db.prepare(
    `SELECT j.id, u.email, j.kind, j.status, j.file_name, j.model_id, j.mode, j.source_lang, j.target_lang,
       j.units_total, j.units_done, j.units_failed, j.input_tokens, j.output_tokens, j.cost_micro, j.error, j.created_at, j.finished_at,
       m.label AS model_label
     FROM jobs j JOIN users u ON u.id = j.user_id LEFT JOIN models m ON m.id = j.model_id
     ${where} ORDER BY j.id DESC LIMIT :size OFFSET :offset`
  ).all({ ...params, size, offset });
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM jobs j JOIN users u ON u.id = j.user_id ${where}`).get(params);

  // Số liệu đầu trang: đếm theo trạng thái (cho các nút lọc), hôm nay, 30 ngày, và theo model 30 ngày.
  const byStatus = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all().map(r => [r.status, r.n]));
  const stats = db.prepare(
    `SELECT SUM(created_at >= ${VN_TODAY}) AS today,
       SUM(status = 'failed' AND created_at >= datetime('now', '-1 day')) AS failed_day,
       COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-30 days') THEN cost_micro END), 0) AS month_cost,
       COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-30 days') THEN units_done END), 0) AS month_units,
       COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-30 days') THEN input_tokens + output_tokens END), 0) AS month_tokens
     FROM jobs`
  ).get();
  for (const k of Object.keys(stats)) stats[k] = Number(stats[k]) || 0;
  const byModel = db.prepare(
    // Video gồm cả chép lời và giọng đọc: một dòng riêng, không gán vào model dịch chữ.
    `SELECT CASE WHEN j.kind = 'video' THEN 'video' ELSE j.model_id END AS model_id,
       CASE WHEN j.kind = 'video' THEN 'Lồng tiếng video' ELSE COALESCE(m.label, j.model_id) END AS label, COUNT(*) AS jobs,
       COALESCE(SUM(j.units_done), 0) AS units, COALESCE(SUM(j.cost_micro), 0) AS cost_micro
     FROM jobs j LEFT JOIN models m ON m.id = j.model_id
     WHERE j.created_at >= datetime('now', '-30 days') GROUP BY 1 ORDER BY cost_micro DESC, jobs DESC LIMIT 8`
  ).all();
  const byKind = db.prepare(
    `SELECT kind, COUNT(*) AS jobs FROM jobs WHERE created_at >= datetime('now', '-30 days') GROUP BY kind ORDER BY jobs DESC`
  ).all();
  return json({ jobs, total, page, size, byStatus, stats, byModel, byKind });
});

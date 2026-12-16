import { handler, requireUser, json } from '@/server/session';
import { getDb } from '@/server/db';
import { pageArgs, ledgerHistory } from '@/server/paging';

export const dynamic = 'force-dynamic';

/** Lịch sử credit của chính mình, phân trang (trang Credit). */
export const GET = handler(async (req) => {
  const u = await requireUser();
  const args = pageArgs(req, { size: 15, max: 50 });
  const { rows, total } = ledgerHistory(getDb(), u.id, args);
  // Không gửi email người quản trị đã điều chỉnh cho khách.
  const safe = rows.map(({ created_by, ...r }) => ({ ...r, created_by: created_by && created_by !== 'sepay' ? 'admin' : created_by }));
  return json({ rows: safe, total, page: args.page, size: args.size });
});

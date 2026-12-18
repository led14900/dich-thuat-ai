import { handler, requireAdmin, json } from '@/server/session';
import { pageArgs } from '@/server/paging';
import { listAdminUsers } from '@/server/admin';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  const sp = new URL(req.url).searchParams;
  const { users, totals, total } = listAdminUsers({ q: sp.get('q'), filter: sp.get('filter'), sort: sp.get('sort'), size, offset });
  return json({ users, totals, total, page, size });
});

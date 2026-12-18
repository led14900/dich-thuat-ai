import { handler, requireUser, json } from '@/server/session';
import { pageArgs } from '@/server/paging';
import { history } from '@/server/cabin/sessions';

export const dynamic = 'force-dynamic';

export const GET = handler(async req => {
  const user = await requireUser();
  return json(history(pageArgs(req), user.id));
});

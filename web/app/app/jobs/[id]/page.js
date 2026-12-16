export const metadata = { title: 'Tài liệu đã dịch' };

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import JobView from './JobView';

export const dynamic = 'force-dynamic';

export default async function JobPage({ params }) {
  if (!(await currentUser())) redirect('/login');
  const { id } = await params;
  return <JobView id={id} />;
}

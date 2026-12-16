export const metadata = { title: 'Tài liệu đã dịch' };

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import JobView from './JobView';

export const dynamic = 'force-dynamic';

export default async function JobPage({ params }) {
  const { id } = await params;
  // Đăng nhập xong quay lại đúng tài liệu đang mở.
  if (!(await currentUser())) redirect(`/login?callbackUrl=${encodeURIComponent(`/app/jobs/${encodeURIComponent(id)}`)}`);
  return <JobView id={id} />;
}

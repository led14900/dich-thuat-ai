export const metadata = { title: 'Tài liệu đã dịch' };

import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { listModels } from '@/server/billing';
import { LANGUAGES } from '@/server/ingest';
import JobView from './JobView';

export const dynamic = 'force-dynamic';

export default async function JobPage({ params }) {
  const { id } = await params;
  // Đăng nhập xong quay lại đúng tài liệu đang mở.
  if (!(await currentUser())) redirect(`/login?callbackUrl=${encodeURIComponent(`/app/jobs/${encodeURIComponent(id)}`)}`);
  // Tên hiển thị của model (job chỉ lưu model_id thô).
  const modelLabels = Object.fromEntries(listModels().map(m => [m.id, m.label]));
  return <JobView id={id} modelLabels={modelLabels} langLabels={Object.fromEntries(LANGUAGES)} />;
}

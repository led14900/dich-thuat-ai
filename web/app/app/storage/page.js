import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import StorageManager from './StorageManager';
import { LANGUAGES } from '@/server/ingest';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bản dịch đã lưu' };

export default async function StoragePage() {
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent('/app/storage')}`); // đăng nhập xong quay lại đúng trang này
  return <StorageManager key={user.id} userId={user.id} langLabels={Object.fromEntries(LANGUAGES)} />;
}

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import StorageManager from './StorageManager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bản dịch đã lưu' };

export default async function StoragePage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  return <StorageManager userId={user.id} />;
}

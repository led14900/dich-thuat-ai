import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import AdminPanel from './AdminPanel';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Quản trị' };

export default async function AdminPage() {
  const u = await currentUser();
  if (!u) redirect('/login');
  if (!u.isAdmin) redirect('/app');
  return <AdminPanel />;
}

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import AdminPanel from './AdminPanel';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const u = await currentUser();
  if (!u) redirect('/login');
  if (!u.isAdmin) redirect('/app');
  return <AdminPanel />;
}

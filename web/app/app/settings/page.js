import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import SettingsView from './SettingsView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cài đặt' };

export default async function SettingsPage() {
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent('/app/settings')}`);
  return <SettingsView key={user.id} userId={user.id} name={user.name || ''} email={user.email} />;
}

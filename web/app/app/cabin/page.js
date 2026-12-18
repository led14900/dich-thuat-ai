import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import CabinClient from '@/components/cabin/CabinClient';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Dịch Cabin trực tiếp',
  description: 'Phiên dịch giọng nói trực tiếp theo thời gian thực ngay trên trình duyệt.',
};

export default async function CabinPage() {
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent('/app/cabin')}`);
  return <CabinClient userId={user.id} initialBalanceMicro={user.balance_micro} />;
}

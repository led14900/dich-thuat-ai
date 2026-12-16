import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { getSetting } from '@/server/db';
import Billing from './Billing';

export const dynamic = 'force-dynamic';

export default async function BillingPage() {
  if (!(await currentUser())) redirect('/login');
  return <Billing vndPerCredit={Number(getSetting('vnd_per_credit'))} contact={process.env.TOPUP_CONTACT || ''} />;
}

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { getSetting } from '@/server/db';
import { cheapestModelPromo } from '@/server/billing';
import Billing from './Billing';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Credit & nạp tiền' };

export default async function BillingPage() {
  if (!(await currentUser())) redirect('/login');
  const promo = {
    vndPerCredit: Number(getSetting('vnd_per_credit')), marketVnd: Number(getSetting('market_vnd_per_usd')),
    ...cheapestModelPromo(),
  };
  return <Billing vndPerCredit={promo.vndPerCredit} promo={promo} />;
}

import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { getSetting } from '@/server/db';
import { listModels, estimateMicro } from '@/server/billing';
import Billing from './Billing';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Credit & nạp tiền' };

export default async function BillingPage() {
  if (!(await currentUser())) redirect('/login');
  const m = listModels({ enabledOnly: true })[0];
  const promo = {
    vndPerCredit: Number(getSetting('vnd_per_credit')), marketVnd: Number(getSetting('market_vnd_per_usd')),
    modelLabel: m?.label, pageMicro: m ? estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }) : 0,
  };
  return <Billing vndPerCredit={promo.vndPerCredit} promo={promo} />;
}

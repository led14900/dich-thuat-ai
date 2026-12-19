import { currentUser } from '@/components/currentUser.server';
import { balance } from './format';
import MobileNavLinks from './MobileNavLinks';

export default async function MobileNav() {
  const user = await currentUser();
  return user ? <MobileNavLinks name={user.name || ''} email={user.email} balance={balance(user.balance_micro)} isAdmin={!!user.isAdmin} /> : null;
}

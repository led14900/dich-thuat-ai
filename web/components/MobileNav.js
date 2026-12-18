import { currentUser } from '@/components/currentUser.server';
import MobileNavLinks from './MobileNavLinks';

export default async function MobileNav() {
  const user = await currentUser();
  return user ? <MobileNavLinks isAdmin={!!user.isAdmin} /> : null;
}

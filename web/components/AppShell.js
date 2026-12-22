import { currentUser } from '@/components/currentUser.server';
import HeaderBar from './HeaderBar';
import MobileNavLinks from './MobileNavLinks';
import { balance } from './format';

/** Đầu trang và thanh tab điện thoại của khu /app, /admin: máy chủ dựng sẵn kèm số dư. */
export default async function AppShell({ children }) {
  const user = await currentUser();
  return (
    <>
      <HeaderBar user={user ? { name: user.name, email: user.email, balance_micro: user.balance_micro, isAdmin: user.isAdmin } : null} />
      {children}
      {user && <MobileNavLinks name={user.name || ''} email={user.email} balance={balance(user.balance_micro)} isAdmin={!!user.isAdmin} />}
    </>
  );
}

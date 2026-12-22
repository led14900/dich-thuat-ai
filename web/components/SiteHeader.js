'use client';
import { usePathname } from 'next/navigation';
import HeaderBar from './HeaderBar';
import MobileNavLinks from './MobileNavLinks';
import { NavSpacer } from './SiteFooter';
import { useAccount } from './account';
import { balance } from './format';

const isApp = (path) => /^\/(app|admin)(\/|$)/.test(path);

/** Đầu trang của các trang công khai. Khu /app, /admin có thanh riêng (AppShell). */
export default function SiteHeader() {
  const path = usePathname() || '';
  const { user } = useAccount(isApp(path) ? null : path);
  return isApp(path) ? null : <HeaderBar user={user} />;
}

/** Thanh tab điện thoại trên trang công khai, chỉ khi đã đăng nhập. */
export function SiteMobileNav() {
  const path = usePathname() || '';
  const { user } = useAccount(null);
  if (isApp(path) || !user) return null;
  return (
    <>
      <NavSpacer />
      <MobileNavLinks name={user.name || ''} email={user.email} balance={balance(user.balance_micro)} isAdmin={!!user.isAdmin} />
    </>
  );
}

'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MAIN_NAV } from './navItems';

const navLink = 'rounded-lg px-3 py-2 font-medium transition-colors hover:bg-paper';

/** Menu trên máy tính (điện thoại dùng MobileNavLinks): tô đậm và đánh dấu aria-current mục đang mở. */
export default function HeaderNavLinks() {
  const path = usePathname() || '';
  return MAIN_NAV.map(({ href, label, match }) => {
    const on = match(path);
    return (
      <Link key={href} href={href} aria-current={on ? 'page' : undefined}
        className={`${navLink} hidden whitespace-nowrap md:block ${on ? 'bg-accent/10 text-accent-dark' : ''}`}>{label}</Link>
    );
  });
}

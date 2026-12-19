'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const navLink = 'rounded-lg px-3 py-2 font-medium transition-colors hover:bg-paper';

/** Menu trên máy tính (điện thoại dùng MobileNavLinks): tô đậm và đánh dấu aria-current mục đang mở. */
export default function HeaderNavLinks({ isAdmin }) {
  const path = usePathname() || '';
  const items = [
    ['/app', 'Dịch', (p) => p === '/app' || p.startsWith('/app/jobs')],
    ['/app/cabin', 'Cabin', (p) => p.startsWith('/app/cabin')],
    ['/app/video', 'Thuyết minh', (p) => p.startsWith('/app/video')],
    ['/app/storage', 'Bản dịch', (p) => p.startsWith('/app/storage')],
    ['/app/billing', 'Credit', (p) => p.startsWith('/app/billing')],
    ...(isAdmin ? [['/admin', 'Quản trị', (p) => p.startsWith('/admin')]] : []),
  ];
  return items.map(([href, label, match]) => {
    const on = match(path);
    return (
      <Link key={href} href={href} aria-current={on ? 'page' : undefined}
        className={`${navLink} hidden md:block ${on ? 'bg-accent/10 text-accent-dark' : ''}`}>{label}</Link>
    );
  });
}

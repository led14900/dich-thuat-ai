'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { IconTranslate, IconWallet, IconShield, IconLogout, IconFile } from './Icons';

/** Thanh tab dưới cùng trên điện thoại (ẩn từ md trở lên). */
export default function MobileNavLinks({ isAdmin }) {
  const path = usePathname();
  const items = [
    ['/app', 'Dịch', IconTranslate, (p) => p === '/app' || p.startsWith('/app/jobs')],
    ['/app/storage', 'Bản dịch', IconFile, (p) => p.startsWith('/app/storage')],
    ['/app/billing', 'Credit', IconWallet, (p) => p.startsWith('/app/billing')],
    ...(isAdmin ? [['/admin', 'Quản trị', IconShield, (p) => p.startsWith('/admin')]] : []),
  ];
  const cls = (on) => `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap text-[11px] font-medium transition-colors ${on ? 'text-accent-dark' : 'text-muted'}`;
  // Nút Thoát nằm ở góc ngón cái dễ chạm nhầm: hỏi lại trước khi đăng xuất.
  const logout = () => { if (confirm('Đăng xuất khỏi tài khoản?')) signOut({ callbackUrl: '/' }); };
  return (
    <>
      <div className="safe-bottom box-content h-16 md:hidden" aria-hidden="true" />
      <nav aria-label="Điều hướng chính" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-md">
          {items.map(([href, label, Icon, match]) => {
            const on = match(path);
            return (
              <Link key={href} href={href} className={cls(on)} aria-current={on ? 'page' : undefined}>
                <Icon width={22} height={22} />
                {label}
              </Link>
            );
          })}
          <button type="button" onClick={logout} className={cls(false)}>
            <IconLogout width={22} height={22} />
            Thoát
          </button>
        </div>
      </nav>
    </>
  );
}

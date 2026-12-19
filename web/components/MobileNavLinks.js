'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { IconTranslate, IconWallet, IconShield, IconLogout, IconFile, IconVideo } from './Icons';

const IconMic = (p) => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" x2="12" y1="19" y2="22" />
  </svg>
);

/** Thanh tab dưới cùng trên điện thoại (ẩn từ md trở lên). */
export default function MobileNavLinks({ isAdmin }) {
  const path = usePathname();
  const items = [
    ['/app', 'Dịch', IconTranslate, (p) => p === '/app' || p.startsWith('/app/jobs')],
    ['/app/cabin', 'Cabin', IconMic, (p) => p.startsWith('/app/cabin')],
    ['/app/video', 'Thuyết minh', IconVideo, (p) => p.startsWith('/app/video')],
    ['/app/storage', 'Bản dịch', IconFile, (p) => p.startsWith('/app/storage')],
    ['/app/billing', 'Credit', IconWallet, (p) => p.startsWith('/app/billing')],
    ...(isAdmin ? [['/admin', 'Quản trị', IconShield, (p) => p.startsWith('/admin')]] : []),
  ];
  const cls = (on) => `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-center text-[11px] leading-tight font-medium transition-colors ${on ? 'text-accent-dark' : 'text-muted'}`;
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

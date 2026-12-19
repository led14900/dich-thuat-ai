'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MAIN_NAV, accountNav } from './navItems';
import { IconUser } from './Icons';
import { AccountPanel, useDismiss } from './AccountMenu';

/**
 * Thanh tab dưới cùng trên điện thoại (ẩn từ md trở lên): 3 công cụ + "Tài khoản"
 * (mở bảng dưới gồm Bản dịch đã lưu, Credit, Cài đặt, Quản trị, Đăng xuất), cùng cách gom như menu máy tính.
 */
export default function MobileNavLinks({ name, email, balance, isAdmin }) {
  const path = usePathname() || '';
  const [open, setOpen] = useState(false);
  const sheetRef = useRef(null);
  const btnRef = useRef(null);
  useDismiss(open, setOpen, sheetRef, btnRef);
  useEffect(() => { setOpen(false); }, [path]);
  const accountOn = accountNav(isAdmin).some((i) => i.match(path));
  const cls = (on) => `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap text-[11px] font-medium transition-colors ${on ? 'text-accent-dark' : 'text-muted'}`;
  return (
    <>
      <div className="safe-bottom box-content h-16 md:hidden" aria-hidden="true" />
      {open && <div className="fixed inset-0 z-30 bg-ink/30 md:hidden" aria-hidden="true" />}
      {open && (
        <div ref={sheetRef} role="dialog" aria-modal="true" aria-label="Tài khoản"
          className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-line bg-white px-3 pb-3 pt-4 shadow-lg md:hidden">
          <div className="mx-auto max-w-md">
            <AccountPanel name={name} email={email} balance={balance} isAdmin={isAdmin} onPick={() => setOpen(false)} big />
          </div>
        </div>
      )}
      <nav aria-label="Điều hướng chính" className="safe-bottom fixed inset-x-0 bottom-0 z-50 border-t border-line bg-white/95 backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-md">
          {MAIN_NAV.map(({ href, label, Icon, match }) => {
            const on = !open && match(path);
            return (
              <Link key={href} href={href} className={cls(on)} aria-current={on ? 'page' : undefined}>
                <Icon width={22} height={22} />
                {label}
              </Link>
            );
          })}
          <button ref={btnRef} type="button" onClick={() => setOpen((v) => !v)} className={cls(open || accountOn)}
            aria-expanded={open} aria-haspopup="dialog">
            <IconUser width={22} height={22} />
            Tài khoản
          </button>
        </div>
      </nav>
    </>
  );
}

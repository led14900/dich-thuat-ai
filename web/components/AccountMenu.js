'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { accountNav } from './navItems';
import { IconLogout, IconChevron } from './Icons';

/** Chữ cái đầu của tên (hoặc email) làm ảnh đại diện. */
export function Avatar({ name, email, size = 32 }) {
  const ch = (String(name || email || '?').trim()[0] || '?').toUpperCase();
  return (
    <span aria-hidden="true" style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-accent/15 text-sm font-semibold text-accent-dark">{ch}</span>
  );
}

/** Đóng khi bấm ra ngoài hoặc Esc; trả focus về nút mở. */
export function useDismiss(open, setOpen, boxRef, triggerRef) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!boxRef.current?.contains(e.target) && !triggerRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    boxRef.current?.querySelector('a,button')?.focus();
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, setOpen, boxRef, triggerRef]);
}

/** Nội dung menu tài khoản, dùng chung cho menu thả xuống (máy tính) và bảng dưới (điện thoại). */
export function AccountPanel({ name, email, balance, isAdmin, onPick, big = false }) {
  const path = usePathname() || '';
  const row = `flex w-full items-center gap-3 rounded-lg px-3 text-left font-medium transition-colors hover:bg-paper ${big ? 'min-h-12 text-base' : 'min-h-10 text-sm'}`;
  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-3 pb-3">
        <Avatar name={name} email={email} size={big ? 40 : 36} />
        <div className="min-w-0">
          {name && <p className="truncate font-semibold text-ink">{name}</p>}
          <p className="truncate text-xs text-muted">{email}</p>
          {balance && <p className="mt-0.5 text-xs text-muted">Số dư: <b className="text-accent-dark">{balance}</b></p>}
        </div>
      </div>
      <ul className="pt-2">
        {accountNav(isAdmin).map(({ href, label, Icon, match }) => {
          const on = match(path);
          return (
            <li key={href}>
              <Link href={href} onClick={onPick} aria-current={on ? 'page' : undefined}
                className={`${row} ${on ? 'bg-accent/10 text-accent-dark' : 'text-ink'}`}>
                <Icon width={18} height={18} />{label}
              </Link>
            </li>
          );
        })}
        <li className="mt-1 border-t border-line pt-1">
          <button type="button" onClick={() => signOut({ callbackUrl: '/' })} className={`${row} text-red-700`}>
            <IconLogout width={18} height={18} />Đăng xuất
          </button>
        </li>
      </ul>
    </>
  );
}

/** Nút tài khoản trên máy tính: menu thả xuống (Bản dịch đã lưu, Credit, Cài đặt, Quản trị, Đăng xuất). */
export default function AccountMenu({ name, email, balance, isAdmin }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const btnRef = useRef(null);
  const path = usePathname() || '';
  const active = accountNav(isAdmin).some((i) => i.match(path));
  useDismiss(open, setOpen, boxRef, btnRef);
  useEffect(() => { setOpen(false); }, [path]);
  return (
    <div className="relative hidden md:block">
      <button ref={btnRef} type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="true"
        aria-label="Tài khoản" title={email}
        className={`flex min-h-11 items-center gap-1 rounded-lg px-1.5 transition-colors hover:bg-paper ${active ? 'bg-accent/10' : ''}`}>
        <Avatar name={name} email={email} />
        <IconChevron width={16} height={16} className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div ref={boxRef} className="absolute right-0 top-full z-30 mt-2 w-64 rounded-xl border border-line bg-white p-2 pt-3 shadow-lg">
          <AccountPanel name={name} email={email} balance={balance} isAdmin={isAdmin} onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

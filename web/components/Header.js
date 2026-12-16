import Link from 'next/link';
import { currentUser } from '@/server/session';
import { BRAND, credit } from './format';
import SignOutButton from './SignOutButton';

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-bold text-ink">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-ink text-sm text-white">文</span>
      <span>{BRAND}</span>
    </Link>
  );
}

export default async function Header() {
  const user = await currentUser();
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Logo />
        <nav className="flex items-center gap-1 text-sm">
          {user ? (
            <>
              <Link href="/app" className="rounded-lg px-3 py-2 font-medium hover:bg-paper">Dịch</Link>
              <Link href="/app/billing" className="rounded-lg px-3 py-2 font-medium hover:bg-paper">Credit</Link>
              {user.isAdmin && <Link href="/admin" className="rounded-lg px-3 py-2 font-medium hover:bg-paper">Quản trị</Link>}
              <Link href="/app/billing" className="ml-2 rounded-lg bg-accent/10 px-3 py-1.5 font-semibold text-accent-dark" title="Số dư">
                {credit(user.balance_micro, 2)} credit
              </Link>
              <SignOutButton />
            </>
          ) : (
            <>
              <Link href="/#bang-gia" className="hidden rounded-lg px-3 py-2 font-medium hover:bg-paper sm:block">Bảng giá</Link>
              <Link href="/login" className="btn-primary ml-2">Đăng nhập</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

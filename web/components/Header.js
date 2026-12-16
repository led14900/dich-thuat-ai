import Link from 'next/link';
import { currentUser } from '@/server/session';
import { BRAND, credit } from './format';
import SignOutButton from './SignOutButton';
import LogoMark from './LogoMark';
import { IconWallet } from './Icons';

export function Logo() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2 whitespace-nowrap font-bold text-ink" aria-label={`${BRAND}, trang chủ`}>
      <LogoMark size={32} />
      <span>{BRAND}</span>
    </Link>
  );
}

const navLink = 'rounded-lg px-3 py-2 font-medium transition-colors hover:bg-paper';

export default async function Header() {
  const user = await currentUser();
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <Logo />
        <nav className="flex items-center gap-1 text-sm" aria-label="Tài khoản">
          {user ? (
            <>
              {/* Trên điện thoại các mục này nằm ở thanh tab dưới cùng (MobileNav). */}
              <Link href="/app" className={`${navLink} hidden md:block`}>Dịch</Link>
              <Link href="/app/storage" className={`${navLink} hidden md:block`}>Bản dịch</Link>
              <Link href="/app/billing" className={`${navLink} hidden md:block`}>Credit</Link>
              {user.isAdmin && <Link href="/admin" className={`${navLink} hidden md:block`}>Quản trị</Link>}
              <Link href="/app/billing" className="ml-1 inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent/10 px-3 font-semibold text-accent-dark" title="Số dư, bấm để nạp thêm">
                <IconWallet width={16} height={16} />
                {credit(user.balance_micro, 2)} credit
              </Link>
              <span className="hidden md:block"><SignOutButton /></span>
            </>
          ) : (
            <>
              <Link href="/#bang-gia" className={`${navLink} hidden sm:block`}>Bảng giá</Link>
              <Link href="/login" className="btn-primary ml-1 whitespace-nowrap">Đăng nhập</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

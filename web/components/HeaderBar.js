import Link from 'next/link';
import { BRAND, balance } from './format';
import { BrandLockup } from './BrandLogo';
import { IconWallet } from './Icons';
import HeaderNavLinks from './HeaderNavLinks';
import AccountMenu from './AccountMenu';

const navLink = 'rounded-lg px-3 py-2 font-medium transition-colors hover:bg-paper';
const TOOL_PAGES = [['/dich-tai-lieu', 'Dịch tài liệu'], ['/dich-cabin', 'Dịch Cabin'], ['/long-tieng-video', 'Lồng tiếng video']];

/** Thanh đầu trang. user = null: khách chưa đăng nhập. */
export default function HeaderBar({ user }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
      <div className="wrap flex h-16 items-center justify-between gap-3">
        <Link href="/" className="-my-1 flex shrink-0 items-center py-1" aria-label={`${BRAND}, trang chủ`}>
          <BrandLockup height={28} />
        </Link>
        {user ? (
          <nav className="flex items-center gap-1 text-sm" aria-label="Tài khoản">
            {/* Trên điện thoại các mục này nằm ở thanh tab dưới cùng (MobileNavLinks). */}
            <HeaderNavLinks />
            <Link href="/app/billing" className="ml-1 inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent/10 px-3 font-semibold text-accent-deep"
              title="Số dư, bấm để nạp thêm" aria-label={`Số dư ${balance(user.balance_micro)}, bấm để nạp thêm`}>
              <IconWallet width={16} height={16} />
              {balance(user.balance_micro)}
            </Link>
            <AccountMenu name={user.name || ''} email={user.email} balance={balance(user.balance_micro)} isAdmin={!!user.isAdmin} />
          </nav>
        ) : (
          <nav className="guest-nav flex items-center gap-1 text-sm" aria-label="Tài khoản">
            {/* Khách chưa đăng nhập: lối vào trang giới thiệu từng công cụ (màn rộng). */}
            {TOOL_PAGES.map(([href, label]) => <Link key={href} href={href} className={`${navLink} hidden whitespace-nowrap lg:block`}>{label}</Link>)}
            <Link href="/#bang-gia" className={`${navLink} hidden sm:block`}>Bảng giá</Link>
            <Link href="/login" className="btn-primary ml-1 whitespace-nowrap">Đăng nhập</Link>
          </nav>
        )}
      </div>
    </header>
  );
}

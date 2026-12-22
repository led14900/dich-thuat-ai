'use client';
import LEGAL from '@/server/legal';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandLockup, BrandSymbol } from './BrandLogo';
import { BRAND } from './format';

/** Chừa chỗ dưới cùng cho thanh tab điện thoại (MobileNavLinks). */
export const NavSpacer = () => <div className="safe-bottom box-content h-16 md:hidden" aria-hidden="true" />;

/**
 * Footer: trang giới thiệu có logo, mô tả và cột liên kết; khu ứng dụng (/app, /admin) chỉ một dòng gọn
 * để không chen vào chỗ làm việc.
 */
export default function SiteFooter() {
  const path = usePathname() || '';
  if (path.startsWith('/app') || path.startsWith('/admin')) {
    return (
      <>
      <footer className="mt-16 border-t border-line px-4 py-5 text-xs text-muted">
        <div className="wrap flex flex-wrap items-center justify-center gap-x-4 gap-y-2 sm:justify-between">
          <span className="inline-flex items-center gap-2"><BrandSymbol size={16} />© {new Date().getFullYear()} {BRAND}</span>
          <nav aria-label="Thông tin" className="flex gap-4 [&>a]:inline-flex [&>a]:min-h-10 [&>a]:items-center [&>a:hover]:text-ink">
            <Link href="/#bang-gia">Bảng giá</Link>
            <Link href="/#hoi-dap">Hỏi đáp</Link>
          </nav>
        </div>
      </footer>
      <NavSpacer />
      </>
    );
  }
  return (
    <footer className="mt-24 border-t border-line bg-white">
      <div className="wrap grid gap-8 py-10 text-sm sm:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Link href="/" aria-label={`${BRAND}, trang chủ`} className="inline-flex"><BrandLockup height={26} /></Link>
          <p className="mt-3 max-w-xs text-muted">Dịch tài liệu, phiên dịch trực tiếp và lồng tiếng video bằng AI. Trả theo mức dùng.</p>
        </div>
        <nav aria-label="Công cụ" className="[&>a]:flex [&>a]:min-h-10 [&>a]:items-center [&>a]:text-muted [&>a:hover]:text-ink">
          <p className="mb-1 font-semibold text-ink">Công cụ</p>
          <Link href="/dich-tai-lieu">Dịch tài liệu</Link>
          <Link href="/dich-cabin">Dịch Cabin</Link>
          <Link href="/long-tieng-video">Lồng tiếng video</Link>
        </nav>
        <nav aria-label="Thông tin" className="[&>a]:flex [&>a]:min-h-10 [&>a]:items-center [&>a]:text-muted [&>a:hover]:text-ink">
          <p className="mb-1 font-semibold text-ink">Thông tin</p>
          <Link href="/#bang-gia">Bảng giá</Link>
          <Link href="/#hoi-dap">Câu hỏi thường gặp</Link>
          {LEGAL.published && <Link href="/dieu-khoan">Điều khoản sử dụng</Link>}
          {LEGAL.published && <Link href="/quyen-rieng-tu">Quyền riêng tư</Link>}
          <Link href="/dich-cabin/chinh-sach-quyen-rieng-tu">Quyền riêng tư app Dịch Cabin</Link>
        </nav>
      </div>
      <p className="border-t border-line px-4 py-4 text-center text-xs text-muted">© {new Date().getFullYear()} {BRAND}</p>
    </footer>
  );
}

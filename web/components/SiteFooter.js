'use client';
import { usePathname } from 'next/navigation';
import { BrandLockup, BrandSymbol } from './BrandLogo';
import { BRAND } from './format';

/**
 * Footer: trang giới thiệu có logo, mô tả và cột liên kết; khu ứng dụng (/app, /admin) chỉ một dòng gọn
 * để không chen vào chỗ làm việc.
 */
export default function SiteFooter() {
  const path = usePathname() || '';
  if (path.startsWith('/app') || path.startsWith('/admin')) {
    return (
      <footer className="mt-16 border-t border-line px-4 py-5 text-xs text-muted">
        <div className="wrap flex flex-wrap items-center justify-center gap-x-4 gap-y-2 sm:justify-between">
          <span className="inline-flex items-center gap-2"><BrandSymbol size={16} />© {new Date().getFullYear()} {BRAND}</span>
          <nav aria-label="Thông tin" className="flex gap-4 [&>a]:inline-flex [&>a]:min-h-10 [&>a]:items-center [&>a:hover]:text-ink">
            <a href="/#bang-gia">Bảng giá</a>
            <a href="/#hoi-dap">Hỏi đáp</a>
          </nav>
        </div>
      </footer>
    );
  }
  return (
    <footer className="mt-24 border-t border-line bg-white">
      <div className="wrap grid gap-8 py-10 text-sm sm:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <a href="/" aria-label={`${BRAND}, trang chủ`} className="inline-flex"><BrandLockup height={26} /></a>
          <p className="mt-3 max-w-xs text-muted">Dịch tài liệu, phiên dịch trực tiếp và lồng tiếng video bằng AI. Trả theo mức dùng.</p>
        </div>
        <nav aria-label="Công cụ" className="[&>a]:flex [&>a]:min-h-10 [&>a]:items-center [&>a]:text-muted [&>a:hover]:text-ink">
          <p className="mb-1 font-semibold text-ink">Công cụ</p>
          <a href="/dich-tai-lieu">Dịch tài liệu</a>
          <a href="/dich-cabin">Dịch Cabin</a>
          <a href="/long-tieng-video">Lồng tiếng video</a>
        </nav>
        <nav aria-label="Thông tin" className="[&>a]:flex [&>a]:min-h-10 [&>a]:items-center [&>a]:text-muted [&>a:hover]:text-ink">
          <p className="mb-1 font-semibold text-ink">Thông tin</p>
          <a href="/#bang-gia">Bảng giá</a>
          <a href="/#hoi-dap">Câu hỏi thường gặp</a>
          <a href="/dich-cabin/chinh-sach-quyen-rieng-tu">Quyền riêng tư Dịch Cabin</a>
        </nav>
      </div>
      <p className="border-t border-line px-4 py-4 text-center text-xs text-muted">© {new Date().getFullYear()} {BRAND}</p>
    </footer>
  );
}

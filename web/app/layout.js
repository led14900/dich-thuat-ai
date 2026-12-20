import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import UpdateNotice from '@/components/UpdateNotice';
import InstallHint from '@/components/InstallHint';
import MobileNav from '@/components/MobileNav';
import Header from '@/components/Header';
import { BrandLockup } from '@/components/BrandLogo';
import CabinLeaveNotice from '@/components/cabin/leaveNotice';
import { BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';

const font = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-be-vietnam',
});

const SITE = siteUrl();
// Tên thương hiệu đứng đầu: người tìm "Dịch AI" thấy ngay đúng trang.
const TITLE = `${BRAND} – Dịch tài liệu, giọng nói và video bằng AI`;
const DESCRIPTION = 'Dịch AI dịch PDF, Word, ảnh giữ định dạng; phiên dịch trực tiếp khi họp; lồng tiếng video YouTube có phụ đề. Trả theo mức dùng, không thuê bao.';

export const metadata = {
  metadataBase: new URL(SITE),
  // iPhone/iPad: "Thêm vào MH chính" mở toàn màn hình như ứng dụng, tên ngắn dưới biểu tượng.
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: 'default' },
  title: {
    default: TITLE,
    template: `%s | ${BRAND}`,
  },
  description: DESCRIPTION,
  applicationName: BRAND,
  keywords: ['Dịch AI', 'dịch tài liệu bằng AI', 'dịch PDF', 'dịch PDF scan', 'dịch file Word', 'dịch song ngữ', 'dịch tài liệu có công thức toán', 'phiên dịch trực tiếp', 'dịch cuộc họp', 'dịch livestream', 'lồng tiếng video', 'thuyết minh video YouTube', 'dịch phụ đề video'],
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    url: '/',
    siteName: BRAND,
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    // Dùng chung ảnh OpenGraph (twitter-image.png trùng hệt nên đã bỏ).
    images: ['/opengraph-image.png'],
    title: TITLE,
    description: DESCRIPTION,
  },
  robots: { index: true, follow: true },
  formatDetection: { telephone: false },
};

export const viewport = {
  themeColor: '#0b2545',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }) {
  return (
    <html lang="vi" className={font.variable}>
      <body className="min-h-screen font-sans">
        <Header />
        {children}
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
          <p className="border-t border-line px-4 py-4 text-center text-xs text-muted">© {new Date().getFullYear()} {BRAND} · {new URL(SITE).host}</p>
        </footer>
        <MobileNav />
        <UpdateNotice />
        <CabinLeaveNotice />
        <InstallHint />
      </body>
    </html>
  );
}

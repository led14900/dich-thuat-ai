import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import UpdateNotice from '@/components/UpdateNotice';
import InstallHint from '@/components/InstallHint';
import SiteHeader, { SiteMobileNav } from '@/components/SiteHeader';
import SiteFooter from '@/components/SiteFooter';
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
    // suppressHydrationWarning: đoạn mã dưới gắn data-signed-in lên <html> trước khi React chạy (components/account.js).
    <html lang="vi" className={font.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('dich-ai:signed-in'))document.documentElement.dataset.signedIn='1'}catch(e){}" }} />
      </head>
      <body className="min-h-screen font-sans">
        <SiteHeader />
        {children}
        <SiteFooter />
        <SiteMobileNav />
        <UpdateNotice />
        <CabinLeaveNotice />
        <InstallHint />
      </body>
    </html>
  );
}

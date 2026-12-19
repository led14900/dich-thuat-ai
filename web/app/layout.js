import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import UpdateNotice from '@/components/UpdateNotice';
import InstallHint from '@/components/InstallHint';
import MobileNav from '@/components/MobileNav';
import Header from '@/components/Header';
import CabinLeaveNotice from '@/components/cabin/leaveNotice';
import { BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';

const font = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-be-vietnam',
});

const SITE = siteUrl();
const DESCRIPTION = 'Dịch PDF, Word, ảnh bằng AI giữ nguyên định dạng; phiên dịch giọng nói trực tiếp khi họp; thuyết minh video YouTube có phụ đề và giọng đọc. Trả theo mức dùng, không thuê bao.';

export const metadata = {
  metadataBase: new URL(SITE),
  // iPhone/iPad: "Thêm vào MH chính" mở toàn màn hình như ứng dụng, tên ngắn dưới biểu tượng.
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: 'default' },
  title: {
    default: `Dịch tài liệu, giọng nói và video bằng AI | ${BRAND}`,
    template: `%s | ${BRAND}`,
  },
  description: DESCRIPTION,
  applicationName: BRAND,
  keywords: ['dịch tài liệu', 'dịch PDF', 'dịch file Word', 'dịch tài liệu bằng AI', 'dịch song ngữ', 'dịch PDF scan', 'dịch hợp đồng', 'dịch tiếng Anh sang tiếng Việt', 'dịch tài liệu có công thức toán', 'dịch LaTeX'],
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    url: '/',
    siteName: BRAND,
    title: `Dịch tài liệu, giọng nói và video bằng AI | ${BRAND}`,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    // Dùng chung ảnh OpenGraph (twitter-image.png trùng hệt nên đã bỏ).
    images: ['/opengraph-image.png'],
    title: `Dịch tài liệu, giọng nói và video bằng AI | ${BRAND}`,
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
        <footer className="mt-24 border-t border-line py-8 text-center text-sm text-muted">
          © {new Date().getFullYear()} {BRAND} · {new URL(SITE).host}
        </footer>
        <MobileNav />
        <UpdateNotice />
        <CabinLeaveNotice />
        <InstallHint />
      </body>
    </html>
  );
}

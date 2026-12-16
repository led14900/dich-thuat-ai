import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import MobileNav from '@/components/MobileNav';
import Header from '@/components/Header';
import { BRAND } from '@/components/format';

const font = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-be-vietnam',
});

const SITE = process.env.NEXTAUTH_URL || 'https://dich.airender.vn';
const DESCRIPTION = 'Dịch tài liệu PDF, Word, ảnh chụp bằng AI, giữ nguyên bảng biểu, tiêu đề, định dạng. Song ngữ 2 cột, 17 chuyên ngành, trả theo token thật, không phí thuê bao.';

export const metadata = {
  metadataBase: new URL(SITE),
  title: {
    default: `${BRAND} — Dịch tài liệu PDF, Word bằng AI giữ nguyên định dạng`,
    template: `%s | ${BRAND}`,
  },
  description: DESCRIPTION,
  applicationName: BRAND,
  keywords: ['dịch tài liệu', 'dịch PDF', 'dịch file Word', 'dịch tài liệu bằng AI', 'dịch song ngữ', 'dịch PDF scan', 'dịch hợp đồng', 'dịch tiếng Anh sang tiếng Việt'],
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    url: '/',
    siteName: BRAND,
    title: `${BRAND} — Dịch tài liệu bằng AI, giữ nguyên định dạng`,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: `${BRAND} — Dịch tài liệu bằng AI, giữ nguyên định dạng`,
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
          © {new Date().getFullYear()} {BRAND} · dich.airender.vn
        </footer>
        <MobileNav />
      </body>
    </html>
  );
}

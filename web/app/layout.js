import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import Header from '@/components/Header';
import { BRAND } from '@/components/format';

const font = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-be-vietnam',
});

export const metadata = {
  metadataBase: new URL(process.env.NEXTAUTH_URL || 'https://dich.airender.vn'),
  title: `${BRAND} — Dịch tài liệu PDF, Word giữ nguyên định dạng`,
  description: 'Dịch PDF, Word, ảnh chụp tài liệu bằng AI. Giữ nguyên bảng biểu, tiêu đề. Trả theo token thật, không phí thuê bao.',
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
      </body>
    </html>
  );
}

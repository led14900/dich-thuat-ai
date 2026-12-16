import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { devLoginEnabled } from '@/server/auth';
import { getSetting } from '@/server/db';
import { BRAND } from '@/components/format';
import LogoMark from '@/components/LogoMark';
import LoginButtons from './LoginButtons';

export const dynamic = 'force-dynamic';

const DESCRIPTION = `Đăng nhập ${BRAND} bằng tài khoản Gmail để dịch tài liệu PDF, Word, ảnh chụp bằng AI. Tài khoản mới được tặng credit dịch thử, không cần thẻ thanh toán.`;

// Mã lỗi next-auth gửi về /login?error=... — hiện kèm mã để dễ tra lỗi cấu hình.
const LOGIN_ERRORS = {
  AccessDenied: 'Tài khoản này không được phép đăng nhập.',
  OAuthCallback: 'Google từ chối xác thực. Thường do Client Secret sai hoặc không khớp Client ID.',
  OAuthSignin: 'Không bắt đầu được đăng nhập Google. Kiểm tra Client ID.',
  Callback: 'Đăng nhập Google xong nhưng web không lưu được tài khoản.',
  Configuration: 'Máy chủ chưa cấu hình đăng nhập đúng.',
  OAuthAccountNotLinked: 'Email này đã gắn với cách đăng nhập khác.',
};

export const metadata = {
  title: 'Đăng nhập bằng Gmail',
  description: DESCRIPTION,
  alternates: { canonical: '/login' },
  // Khai báo lại ảnh: openGraph/twitter của trang ghi đè cả khối của layout, không gộp.
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/login', title: `Đăng nhập ${BRAND}`, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: `Đăng nhập ${BRAND}`, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

const BENEFITS = [
  'Dịch PDF (kể cả bản scan), Word, ảnh chụp và văn bản dán vào',
  'Giữ nguyên tiêu đề, bảng biểu, danh sách trong file Word',
  'Song ngữ xen kẽ, song ngữ 2 cột hoặc chỉ bản dịch',
  'Trả theo token thật — không thuê bao, không phí ẩn',
];

export default async function LoginPage({ searchParams }) {
  if (await currentUser()) redirect('/app');
  const { error } = (await searchParams) || {};
  const bonus = Number(getSetting('signup_bonus_micro')) / 1e6;

  return (
    <main className="mx-auto grid max-w-5xl items-center gap-10 px-4 py-16 md:grid-cols-2">
      <section className="order-2 md:order-1">
        <h2 className="text-2xl font-bold">Dịch tài liệu bằng AI, giữ nguyên định dạng</h2>
        <ul className="mt-5 space-y-3 text-muted">
          {BENEFITS.map(b => (
            <li key={b} className="flex gap-3"><span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />{b}</li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted">
          Xem <Link href="/#bang-gia" className="font-medium text-accent-dark underline">bảng giá theo model</Link> hoặc{' '}
          <Link href="/#hoi-dap" className="font-medium text-accent-dark underline">câu hỏi thường gặp</Link>.
        </p>
      </section>

      <section className="card order-1 p-8 text-center md:order-2">
        <LogoMark size={48} className="mx-auto" />
        <h1 className="mt-4 text-2xl font-bold">Đăng nhập {BRAND}</h1>
        <p className="mt-2 text-sm text-muted">
          Dùng tài khoản Gmail, không cần tạo mật khẩu riêng.
          {bonus > 0 && <> Tài khoản mới được tặng <b className="text-accent-dark">{bonus.toLocaleString('vi-VN')} credit</b> để dịch thử.</>}
        </p>
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {LOGIN_ERRORS[error] || 'Đăng nhập chưa thành công, vui lòng thử lại.'}
            <span className="mt-1 block text-xs text-red-500">Mã lỗi: {String(error).slice(0, 40)}</span>
          </p>
        )}
        <LoginButtons google={!!process.env.GOOGLE_CLIENT_ID} dev={devLoginEnabled()} />
        <p className="mt-6 text-xs text-muted">
          Bằng việc đăng nhập, bạn đồng ý để {BRAND} lưu email và tên tài khoản Google để quản lý credit. Tài liệu của bạn chỉ bạn tải được.
        </p>
      </section>
    </main>
  );
}

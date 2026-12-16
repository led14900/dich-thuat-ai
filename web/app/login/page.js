import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { devLoginEnabled } from '@/server/auth';
import { getSetting } from '@/server/db';
import { BRAND } from '@/components/format';
import LogoMark from '@/components/LogoMark';
import LoginButtons from './LoginButtons';

export const dynamic = 'force-dynamic';

const DESCRIPTION = `Đăng nhập ${BRAND} bằng Gmail để dịch PDF, Word, ảnh chụp bằng AI. Tài khoản mới có credit dịch thử, không cần thẻ.`;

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
  'PDF (cả bản scan), Word, ảnh chụp, văn bản dán vào',
  'Giữ tiêu đề, bảng, danh sách trong file Word',
  'Song ngữ 2 cột, xen kẽ hoặc chỉ bản dịch',
  'Trả theo token, không thuê bao',
];

export default async function LoginPage({ searchParams }) {
  if (await currentUser()) redirect('/app');
  const { error } = (await searchParams) || {};
  const bonus = Number(getSetting('signup_bonus_micro')) / 1e6;

  return (
    <main className="wrap grid items-center gap-10 py-10 sm:py-16 md:grid-cols-2 md:gap-16">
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
          Dùng Gmail, không cần mật khẩu riêng.
          {bonus > 0 && <> Tài khoản mới có <b className="text-accent-dark">{bonus.toLocaleString('vi-VN')} credit</b> dịch thử.</>}
        </p>
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {LOGIN_ERRORS[error] || 'Đăng nhập chưa thành công, vui lòng thử lại.'}
            {/* Chỉ hiện mã dạng chữ-số: không để đường dẫn lạ chèn câu chữ tuỳ ý vào trang. */}
            {/^[A-Za-z0-9_]{1,40}$/.test(String(error)) && <span className="mt-1 block text-xs text-red-500">Mã lỗi: {String(error)}</span>}
          </p>
        )}
        <LoginButtons google={!!process.env.GOOGLE_CLIENT_ID} dev={devLoginEnabled()} />
        <p className="mt-6 text-xs text-muted">
          Đăng nhập là bạn đồng ý cho {BRAND} lưu email và tên Google để quản lý credit. Máy chủ xoá tài liệu sau khi dịch xong: bản dịch lưu trên trình duyệt của bạn.
        </p>
      </section>
    </main>
  );
}

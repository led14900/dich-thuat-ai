import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { devLoginEnabled } from '@/server/auth';
import { getSetting } from '@/server/db';
import { BRAND } from '@/components/format';
import LogoMark from '@/components/LogoMark';
import LoginButtons from './LoginButtons';
import Photo from '@/components/Photo';

export const dynamic = 'force-dynamic';

// Mô tả chia sẻ theo cấu hình thưởng hiện hành: admin tắt thưởng đăng ký thì không quảng bá credit dịch thử.
const description = (bonus) => `Đăng nhập ${BRAND} bằng Gmail để dịch tài liệu, phiên dịch trực tiếp và lồng tiếng video bằng AI.`
  + (bonus > 0 ? ' Tài khoản mới có credit dịch thử, không cần thẻ.' : ' Trả theo lượng dùng, không thuê bao.');

// Mã lỗi next-auth gửi về /login?error=... Câu chữ dành cho người dùng; chi tiết cấu hình xem ở log máy chủ.
const LOGIN_ERRORS = {
  AccessDenied: 'Tài khoản này không được phép đăng nhập.',
  OAuthCallback: 'Xác thực Google bị gián đoạn hoặc đã bị huỷ. Vui lòng thử lại.',
  OAuthSignin: 'Chưa mở được trang đăng nhập Google. Vui lòng thử lại sau ít phút.',
  Callback: 'Đăng nhập Google xong nhưng chưa lưu được tài khoản. Vui lòng thử lại.',
  Configuration: 'Đăng nhập đang tạm bảo trì. Vui lòng quay lại sau.',
  OAuthAccountNotLinked: 'Email này đã gắn với cách đăng nhập khác.',
};

/** Chỉ nhận đường dẫn nội bộ ("/app/..."), không nhận "//host" hay địa chỉ ngoài: tránh chuyển hướng ra trang lạ. */
function safeCallback(v) {
  const s = typeof v === 'string' ? v : '';
  // Không quay về chính /login (đã đăng nhập mà về /login sẽ chuyển hướng vòng tròn).
  return /^\/(?![\/\\])/.test(s) && !/[\r\n]/.test(s) && !/^\/login(?:[/?#]|$)/.test(s) ? s : '/app';
}

export function generateMetadata() {
  const DESCRIPTION = description(Number(getSetting('signup_bonus_micro')));
  return {
    title: 'Đăng nhập bằng Gmail',
    description: DESCRIPTION,
    alternates: { canonical: '/login' },
    // Khai báo lại ảnh: openGraph/twitter của trang ghi đè cả khối của layout, không gộp.
    openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/login', title: `Đăng nhập ${BRAND}`, description: DESCRIPTION, images: ['/opengraph-image.png'] },
    twitter: { card: 'summary_large_image', title: `Đăng nhập ${BRAND}`, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  };
}

const BENEFITS = [
  'Dịch tài liệu: PDF (cả bản scan), Word, ảnh; giữ bảng, tiêu đề, song ngữ 2 cột',
  'Dịch Cabin: phiên dịch trực tiếp khi họp, gọi video, xem livestream',
  'Lồng tiếng video: phụ đề và giọng đọc bản dịch cho video YouTube hoặc file của bạn',
  'Một số dư credit cho cả ba, trả theo mức dùng, không thuê bao',
];

export default async function LoginPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const callbackUrl = safeCallback(sp.callbackUrl);
  if (await currentUser()) redirect(callbackUrl);
  // ?error=a&error=b cho ra mảng; tra bằng hasOwn để "constructor", "toString"... không lấy nhầm hàm của Object.
  const error = Array.isArray(sp.error) ? sp.error[0] : sp.error;
  const errorText = typeof error === 'string' && Object.hasOwn(LOGIN_ERRORS, error) ? LOGIN_ERRORS[error] : 'Đăng nhập chưa thành công, vui lòng thử lại.';
  const bonus = Number(getSetting('signup_bonus_micro')) / 1e6;

  return (
    <main className="wrap grid items-center gap-10 py-10 sm:py-16 md:grid-cols-2 md:gap-16">
      <section className="order-2 md:order-1">
        <Photo name="login" width={1200} height={750} sizes="(min-width: 768px) 520px, 100vw"
          alt="Bàn làm việc với laptop, tài liệu in, điện thoại và tai nghe"
          className="mb-6 aspect-[8/5] w-full rounded-2xl bg-paper object-cover shadow-sm" />
        <p className="text-2xl font-bold">Dịch tài liệu, giọng nói và video bằng AI</p>
        <ul className="mt-5 space-y-3 text-muted">
          {BENEFITS.map(b => (
            <li key={b} className="flex gap-3"><span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />{b}</li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted">
          Xem <Link href="/#bang-gia" className="font-medium text-accent-dark underline">bảng giá</Link> hoặc{' '}
          <Link href="/#hoi-dap" className="font-medium text-accent-dark underline">câu hỏi thường gặp</Link>.
        </p>
      </section>

      <section className="card order-1 p-8 text-center md:order-2">
        <LogoMark size={48} className="mx-auto" />
        <h1 className="mt-4 text-2xl font-bold">Đăng nhập {BRAND}</h1>
        <p className="mt-2 text-sm text-muted">
          Dùng Gmail, không cần mật khẩu riêng.
          {bonus > 0 && <> Tài khoản mới có <b className="text-accent-dark">{bonus.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} credit</b> dùng thử.</>}
        </p>
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {errorText}
            {/* Chỉ hiện mã dạng chữ-số: không để đường dẫn lạ chèn câu chữ tuỳ ý vào trang. */}
            {/^[A-Za-z0-9_]{1,40}$/.test(String(error)) && <span className="mt-1 block text-xs text-red-500">Mã lỗi: {String(error)}</span>}
          </p>
        )}
        {/* Thiếu Client Secret thì đăng nhập Google chắc chắn lỗi: không hiện nút. */}
        <LoginButtons google={!!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)} dev={devLoginEnabled()} callbackUrl={callbackUrl} />
        <p className="mt-6 text-xs text-muted">
          Đăng nhập là bạn đồng ý cho {BRAND} lưu email và tên Google để quản lý credit. Máy chủ xoá tài liệu sau khi dịch xong: bản dịch lưu trên trình duyệt của bạn.
        </p>
      </section>
    </main>
  );
}

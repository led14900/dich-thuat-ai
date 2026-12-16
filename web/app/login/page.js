import { redirect } from 'next/navigation';
import { currentUser } from '@/server/session';
import { devLoginEnabled } from '@/server/auth';
import { getSetting } from '@/server/db';
import LoginButtons from './LoginButtons';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if (await currentUser()) redirect('/app');
  const bonus = Number(getSetting('signup_bonus_micro')) / 1e6;
  return (
    <main className="mx-auto max-w-md px-4 py-20">
      <div className="card p-8 text-center">
        <h1 className="text-2xl font-bold">Đăng nhập</h1>
        <p className="mt-2 text-sm text-muted">
          Dùng tài khoản Gmail, không cần mật khẩu riêng.
          {bonus > 0 && <> Tài khoản mới được tặng <b className="text-accent-dark">{bonus} credit</b> để dịch thử.</>}
        </p>
        <LoginButtons google={!!process.env.GOOGLE_CLIENT_ID} dev={devLoginEnabled()} />
      </div>
    </main>
  );
}

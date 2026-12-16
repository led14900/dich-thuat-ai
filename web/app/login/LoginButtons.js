'use client';
import { signIn } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { Spinner } from '@/components/Icons';

export default function LoginButtons({ google, dev }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false); // đang chuyển sang Google / tạo phiên: chặn bấm lặp
  // Bấm "Quay lại" từ trang Google: trình duyệt khôi phục trang cũ, mở lại nút.
  useEffect(() => {
    const reset = (e) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);
  const go = (provider, opts) => { setBusy(true); signIn(provider, opts).catch(() => setBusy(false)); };
  return (
    <div className="mt-6 space-y-4">
      {google ? (
        <button onClick={() => go('google', { callbackUrl: '/app' })} disabled={busy} className="btn-ghost w-full py-3">
          {busy && <Spinner />}
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          Tiếp tục với Google
        </button>
      ) : (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Chưa cấu hình GOOGLE_CLIENT_ID trong .env.</p>
      )}
      {dev && (
        <form onSubmit={(e) => { e.preventDefault(); go('dev', { email, callbackUrl: '/app' }); }} className="border-t border-line pt-4 text-left">
          <label className="label" htmlFor="dev-email">Đăng nhập thử (chỉ localhost)</label>
          <div className="flex gap-2">
            <input id="dev-email" className="input" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="email@gmail.com" />
            <button disabled={busy} className="btn-primary">Vào</button>
          </div>
        </form>
      )}
    </div>
  );
}

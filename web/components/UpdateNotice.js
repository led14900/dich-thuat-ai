'use client';
import { useEffect, useState } from 'react';

const MINE = process.env.APP_VERSION || '';
const EVERY = 5 * 60 * 1000;

/**
 * Tab mở từ trước khi cập nhật vẫn chạy mã cũ: gọi API đã đổi có thể báo lỗi giả,
 * thiếu nút mới. So phiên bản với máy chủ mỗi 5 phút và khi quay lại tab; khác thì mời tải lại.
 */
export default function UpdateNotice() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!MINE) return;
    let last = 0, done = false;
    const check = async () => {
      if (done || document.hidden || Date.now() - last < 30_000) return;
      last = Date.now();
      try {
        const r = await fetch('/api/version', { cache: 'no-store' });
        if (!r.ok) return;
        const { version } = await r.json();
        // Đã biết có bản mới: báo một lần rồi thôi hỏi máy chủ.
        if (version && version !== MINE) { setStale(true); stop(); }
      } catch {}
    };
    const t = setInterval(check, EVERY);
    const stop = () => { done = true; clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return stop;
  }, []);
  // Báo cho gợi ý cài ứng dụng (InstallHint) tạm ẩn: hai khung cùng vị trí, không để chồng lên nhau.
  useEffect(() => {
    if (!stale) return;
    document.documentElement.dataset.updateNotice = '1';
    return () => { delete document.documentElement.dataset.updateNotice; };
  }, [stale]);
  if (!stale) return null;
  return (
    <div role="status" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 mx-auto md:top-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      <span>Trang web vừa được cập nhật.</span>
      <button onClick={() => location.reload()} className="min-h-10 shrink-0 rounded-lg bg-white px-3 py-1.5 font-semibold text-ink">Tải lại</button>
    </div>
  );
}

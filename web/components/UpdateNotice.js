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
    let last = 0;
    const check = async () => {
      if (document.hidden || Date.now() - last < 30_000) return;
      last = Date.now();
      try {
        const r = await fetch('/api/version', { cache: 'no-store' });
        if (!r.ok) return;
        const { version } = await r.json();
        if (version && version !== MINE) setStale(true);
      } catch {}
    };
    const t = setInterval(check, EVERY);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, []);
  if (!stale) return null;
  return (
    <div role="status" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 mx-auto md:top-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      <span>Trang web vừa được cập nhật.</span>
      <button onClick={() => location.reload()} className="shrink-0 rounded-lg bg-white px-3 py-1.5 font-semibold text-ink">Tải lại</button>
    </div>
  );
}

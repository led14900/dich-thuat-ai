'use client';
import { useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';

/**
 * Tài khoản trên các trang giới thiệu: HTML của trang dựng sẵn cho mọi người (server.js, revalidate), phần riêng của
 * từng khách do trình duyệt hỏi /api/me. Khu /app và /admin không dùng: máy chủ dựng sẵn đầu trang kèm số dư.
 */
const PENDING = { ready: false, user: null };
let state = PENDING;
let asking = false;
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

// Lần trước đã đăng nhập: layout.js giấu nút "Đăng nhập" ngay từ đầu, trang không nháy từ khách sang tài khoản.
export const SIGNED_IN_KEY = 'dich-ai:signed-in';

function remember(user) {
  try { if (user) localStorage.setItem(SIGNED_IN_KEY, '1'); else localStorage.removeItem(SIGNED_IN_KEY); } catch { /* bị chặn */ }
  if (!user) delete document.documentElement.dataset.signedIn;
}

async function ask() {
  if (asking) return;
  asking = true;
  try {
    const r = await fetch('/api/me?optional=1', { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    state = { ready: true, user: (await r.json()).user };
    remember(state.user);
  } catch {
    // Mất mạng: đã biết thì giữ, chưa biết thì hiện như khách (bấm Đăng nhập vẫn vào thẳng nếu còn phiên).
    if (!state.ready) { state = { ready: true, user: null }; delete document.documentElement.dataset.signedIn; }
  } finally {
    asking = false;
    listeners.forEach(fn => fn());
  }
}

/** { ready, user }. Hỏi lại mỗi lần key đổi (chuyển trang) để số dư không cũ. */
export function useAccount(key) {
  const s = useSyncExternalStore(subscribe, () => state, () => PENDING);
  useEffect(() => { if (key !== null) ask(); }, [key]);
  return s;
}

const useUser = () => useSyncExternalStore(subscribe, () => state, () => PENDING).user;

/** Nút vào công cụ: đã đăng nhập thì mở thẳng, chưa thì qua trang đăng nhập rồi quay lại đúng chỗ. */
export function AppLink({ to = '/app', userLabel, children, ...props }) {
  const user = useUser();
  const href = user ? to : to === '/app' ? '/login' : `/login?callbackUrl=${encodeURIComponent(to)}`;
  return <Link href={href} {...props}>{(user && userLabel) || children}</Link>;
}

/** Nội dung chỉ dành cho khách chưa đăng nhập; other: nội dung thay thế khi đã đăng nhập. */
export function GuestOnly({ children, other = null }) {
  return useUser() ? other : children;
}

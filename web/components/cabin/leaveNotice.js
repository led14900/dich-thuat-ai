'use client';
/**
 * Rời trang Cabin bằng link trong trang khi phiên đang chạy: phiên dừng, bản ghi được lưu sau khi trang đã
 * chuyển. Trang đích (bất kỳ) hiện một thông báo nhỏ cho biết kết quả.
 * Trạng thái giữ trong sessionStorage: pending → saved | failed | stopped.
 */
import { useEffect, useState } from 'react';

const KEY = 'dichai.cabin.leave';
const EVENT = 'dichai:cabin-leave';

const TEXT = {
  saved: 'Phiên đã dừng và được lưu.',
  failed: 'Phiên đã dừng nhưng chưa lưu được bản ghi trên trình duyệt này.',
  stopped: 'Phiên dịch đã dừng.',
};

function read() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

function write(value) {
  try {
    if (value) sessionStorage.setItem(KEY, value);
    else sessionStorage.removeItem(KEY);
  } catch {}
}

/** Người dùng đồng ý rời trang giữa phiên. */
export function markLeaving() {
  write('pending');
}

/** Phiên đã dừng sau khi rời trang: saved | failed | stopped. Chỉ có tác dụng khi đang chờ (đã đồng ý rời). */
export function resolveLeaving(state) {
  if (typeof window === 'undefined' || read() !== 'pending') return;
  write(state);
  window.dispatchEvent(new Event(EVENT));
}

export default function CabinLeaveNotice() {
  const [text, setText] = useState('');

  useEffect(() => {
    let hide = null;
    const check = () => {
      const state = read();
      if (!TEXT[state]) return;
      write(null);
      setText(TEXT[state]);
      clearTimeout(hide);
      hide = setTimeout(() => setText(''), 6000);
    };
    check();
    window.addEventListener(EVENT, check);
    return () => {
      window.removeEventListener(EVENT, check);
      clearTimeout(hide);
    };
  }, []);

  if (!text) return null;
  return (
    <div role="status" data-testid="cabin-leave-notice"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      <span>{text}</span>
      <button type="button" onClick={() => setText('')} className="min-h-10 shrink-0 rounded-lg bg-white px-3 py-1.5 font-semibold text-ink">Đóng</button>
    </div>
  );
}

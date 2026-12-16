'use client';
import { useEffect, useState } from 'react';

/** Ô ngôn ngữ đích trong dòng minh hoạ: đổi lần lượt để thấy dịch được theo mọi chiều, không chỉ sang tiếng Việt. */
const TARGETS = ['VI', 'EN', '日', '中', 'FR', '한', 'DE', 'ES'];

export default function TargetCycle() {
  const [k, setK] = useState(0);
  useEffect(() => {
    // Theo dõi cả khi người dùng đổi "giảm chuyển động" lúc trang đang mở; tab ẩn thì không đổi chữ.
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const t = setInterval(() => { if (!mq.matches && !document.hidden) setK(x => (x + 1) % TARGETS.length); }, 2200);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="grid h-8 min-w-8 place-items-center rounded-full bg-accent-dark px-3 text-[11px] font-bold text-white shadow-sm">
      <span key={k} className="pop-in">{TARGETS[k]}</span>
    </span>
  );
}

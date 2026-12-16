'use client';
import { useEffect, useState } from 'react';

/** Ô ngôn ngữ đích trong dòng minh hoạ: đổi lần lượt để thấy dịch được theo mọi chiều, không chỉ sang tiếng Việt. */
const TARGETS = ['VI', 'EN', '日', '中', 'FR', '한', 'DE', 'ES'];

export default function TargetCycle() {
  const [k, setK] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setK(x => (x + 1) % TARGETS.length), 2200);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="grid h-8 min-w-8 place-items-center rounded-full bg-accent-dark px-3 text-[11px] font-bold text-white shadow-sm">
      <span key={k} className="pop-in">{TARGETS[k]}</span>
    </span>
  );
}

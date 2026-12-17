'use client';
import { useEffect } from 'react';

/**
 * Bật hiệu ứng "hiện dần khi cuộn tới" cho mọi phần tử .reveal trên trang.
 * Chạy bằng IntersectionObserver nên dùng được trên Chrome, Firefox, Safari.
 * Chưa chạy JavaScript thì không ẩn gì cả (lớp reveal-on chỉ gắn khi component này chạy).
 */
export default function Reveal() {
  // Dừng hiệu ứng lặp của các khối đã ra khỏi màn hình (CSS .anim-off): chạy cả khi bật "giảm chuyển động".
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const blocks = [...document.querySelectorAll('main > section, main > .marquee-wrap')];
    const io = new IntersectionObserver(entries => {
      for (const e of entries) e.target.classList.toggle('anim-off', !e.isIntersecting);
    }, { rootMargin: '80px 0px' });
    blocks.forEach(el => io.observe(el));
    return () => { io.disconnect(); blocks.forEach(el => el.classList.remove('anim-off')); };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    const els = [...document.querySelectorAll('.reveal')];
    // Phần tử đã nằm trong màn hình lúc mở trang: hiện luôn, không nháy.
    const vh = window.innerHeight;
    els.forEach(el => { if (el.getBoundingClientRect().top < vh * 0.9) el.classList.add('in'); });
    root.classList.add('reveal-on');
    const show = el => { el.classList.add('in'); io.unobserve(el); };
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      // Cuộn nhanh/nhảy bằng liên kết có thể bỏ qua phần tử ở giữa: hiện luôn mọi thứ đã nằm phía trên màn hình.
      const bottom = window.innerHeight;
      for (const el of els) if (!el.classList.contains('in') && el.getBoundingClientRect().top < bottom) show(el);
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    els.forEach(el => { if (!el.classList.contains('in')) io.observe(el); });
    // Cuộn tới cuối trang (hoặc nhảy tới vùng không có khối .reveal nào): khối thấp sát đáy có thể
    // không bao giờ đạt ngưỡng của observer — hiện mọi thứ đã vào màn hình.
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const bottom = window.innerHeight;
        for (const el of els) if (!el.classList.contains('in') && el.getBoundingClientRect().top < bottom) show(el);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { io.disconnect(); window.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); root.classList.remove('reveal-on'); };
  }, []);
  return null;
}

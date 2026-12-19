import Link from 'next/link';

/**
 * Trang chủ: ba công cụ dịch trong một tài khoản (tài liệu, Cabin trực tiếp, thuyết minh video).
 * Thuần server component, hình minh hoạ bằng CSS (không tải thêm JS). Hiệu ứng lặp tắt trên điện thoại (globals.css).
 */

const href = (user, path) => (user ? path : `/login?callbackUrl=${encodeURIComponent(path)}`);

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" />
    </svg>
  );
}

/** Tài liệu: trang giấy, tia quét chạy dọc, dòng dịch hiện dần. */
function DocArt() {
  return (
    <div className="relative mx-auto h-36 w-28 overflow-hidden rounded-lg border border-line bg-white shadow-sm" aria-hidden>
      <div className="space-y-1.5 p-3">
        <div className="h-2 w-3/4 rounded bg-ink/70" />
        {[90, 100, 80, 95].map((w, k) => <div key={k} className="h-1.5 rounded bg-slate-200" style={{ width: `${w}%` }} />)}
        <div className="mt-2 grid grid-cols-3 gap-1">{Array.from({ length: 6 }, (_, k) => <div key={k} className="h-3 rounded-sm bg-accent/15" />)}</div>
        {[85, 70].map((w, k) => <div key={k} className="h-1.5 rounded bg-blue-300/70" style={{ width: `${w}%` }} />)}
      </div>
      <div className="scan-line absolute inset-x-0 top-6 h-6 bg-gradient-to-b from-transparent via-accent/25 to-transparent" />
    </div>
  );
}

/** Cabin: micro, sóng âm và phụ đề trực tiếp. */
function CabinArt() {
  return (
    <div className="mx-auto w-full max-w-[15rem]" aria-hidden>
      <div className="flex items-center justify-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-ink text-white ring-4 ring-accent/20">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
        </span>
        <div className="flex h-10 items-center gap-[3px]">
          {[40, 75, 55, 95, 60, 85, 45, 70, 35, 65, 50].map((h, k) => (
            <span key={k} className="eq-bar w-[4px] rounded-full bg-accent" style={{ height: `${h}%`, animationDelay: `${(k % 5) * -0.18}s` }} />
          ))}
        </div>
      </div>
      <div className="mt-4 space-y-1.5 rounded-lg bg-ink px-3 py-2 text-left text-[11px] leading-snug">
        <p className="text-white/55">Let&apos;s review the quarterly numbers…</p>
        <p className="font-medium text-white">Cùng xem lại số liệu quý này…<span className="caret-blink ml-0.5 text-accent">▍</span></p>
      </div>
    </div>
  );
}

/** Video: khung phát, phụ đề đổi qua lại giữa lời gốc và bản dịch, thanh tiến độ theo phần. */
function VideoArt() {
  return (
    <div className="mx-auto w-full max-w-[15rem] overflow-hidden rounded-lg bg-ink shadow-sm" aria-hidden>
      <div className="relative grid aspect-video place-items-center bg-gradient-to-br from-ink via-[#123a63] to-[#0e6f6c]">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15 ring-1 ring-white/30">
          <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 text-white" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>
        </span>
        <div className="absolute inset-x-2 bottom-2 grid text-center text-[11px] font-medium leading-tight">
          <span className="sub-swap col-start-1 row-start-1 rounded bg-black/70 px-1.5 py-0.5 text-white">Xin chào, hôm nay mình sẽ…</span>
          <span className="sub-swap sub-swap-2 col-start-1 row-start-1 rounded bg-black/70 px-1.5 py-0.5 text-white/80">Hi, today I&apos;m going to…</span>
        </div>
      </div>
      <div className="flex gap-1 p-2">
        <span className="h-1.5 flex-1 rounded-full bg-emerald-400" />
        <span className="h-1.5 flex-1 rounded-full bg-emerald-400" />
        <span className="progress-active h-1.5 flex-1 rounded-full bg-accent" />
        <span className="h-1.5 flex-1 rounded-full bg-white/20" />
      </div>
    </div>
  );
}

const PRODUCTS = [
  {
    key: 'doc', title: 'Dịch tài liệu', tag: 'PDF · Word · Ảnh', art: DocArt, path: '/app', cta: 'Dịch tài liệu',
    desc: 'Tải file lên, nhận file Word đã dịch giữ nguyên bảng, tiêu đề và công thức.',
    points: ['Đọc được bản scan, ảnh chụp', 'Song ngữ 2 cột hoặc chỉ bản dịch', 'Dịch tiếp khi hết credit, không tính lại'],
  },
  {
    key: 'cabin', title: 'Dịch Cabin trực tiếp', tag: 'Micro · Âm thanh tab', art: CabinArt, path: '/app/cabin', cta: 'Mở Dịch Cabin',
    desc: 'Phiên dịch giọng nói ngay trên trình duyệt: họp, hội thảo, gọi video, xem livestream.',
    points: ['Nói vào micro, nghe AI đọc bản dịch', 'Thu âm thanh tab (Zoom, Meet, YouTube): phụ đề trực tiếp', 'Toàn màn hình, lưu lịch sử phiên'],
  },
  {
    key: 'video', title: 'Thuyết minh video', tag: 'YouTube · File video', art: VideoArt, path: '/app/video', cta: 'Thử thuyết minh video', fresh: true,
    desc: 'Dán link YouTube hoặc tải video lên: chép lời, dịch phụ đề và đọc thuyết minh.',
    points: ['Giọng trình duyệt miễn phí hoặc giọng AI ghép sẵn', 'Video dài làm từng phần, xem ngay khi phần đầu xong', 'Tải phụ đề .srt/.vtt, Word, video đã ghép tiếng'],
  },
];

/** Điểm nổi bật của thẻ video theo tính năng máy chủ đang bật (không hứa tính năng đang tắt). */
function videoPoints({ separation, vieneu, clone }) {
  return [
    vieneu ? 'Giọng Việt tự nhiên VieNeu, bạn duyệt cách đọc từ tiếng Anh trước khi đọc' : 'Giọng trình duyệt miễn phí hoặc giọng AI ghép sẵn',
    ...(vieneu && clone ? ['Đọc bằng chính giọng của bạn: chỉ cần ghi âm 8 giây'] : []),
    separation ? 'Tách nhạc nền, tự kéo to nhỏ nhạc và giọng thuyết minh khi xem' : 'Tự kéo to nhỏ tiếng gốc và giọng thuyết minh khi xem',
    'Video dài làm từng phần, xem ngay khi phần đầu xong',
    'Tải phụ đề .srt/.vtt, Word, video đã ghép tiếng',
  ];
}

export default function ProductSuite({ user, separation = false, vieneu = false, clone = false }) {
  return (
    <section id="cong-cu" className="relative scroll-mt-20 overflow-hidden border-b border-line">
      <div className="dot-grid pointer-events-none absolute inset-0" aria-hidden />
      <div className="wrap relative py-14 sm:py-20">
        <h2 className="reveal text-center text-3xl font-bold">Ba công cụ dịch, một tài khoản<span className="h-bar" /></h2>
        <p className="reveal mx-auto mt-4 max-w-2xl text-center text-muted">
          Dùng chung số dư credit. Tài liệu, giọng nói và video của bạn chỉ lưu trên trình duyệt, máy chủ không giữ lại.
        </p>
        <div className="mt-10 grid gap-5 lg:grid-cols-3">
          {PRODUCTS.map((p, k) => {
            const Art = p.art;
            return (
              <article key={p.key} style={{ '--d': `${k * 110}ms` }}
                className={`reveal card group relative flex flex-col p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-ink/5 sm:p-6 ${p.fresh ? 'ring-2 ring-accent/40' : ''}`}>
                {p.fresh && <span className="badge absolute right-4 top-4 bg-accent text-white">Mới</span>}
                <div className="grid h-44 place-items-center rounded-xl bg-paper"><Art /></div>
                <span className="mt-5 text-xs font-semibold uppercase tracking-wide text-accent-deep">{p.tag}</span>
                <h3 className="mt-1 text-xl font-bold">{p.title}</h3>
                <p className="mt-2 text-sm text-muted">{p.desc}</p>
                <ul className="mt-4 space-y-2 text-sm">
                  {(p.key === 'video' ? videoPoints({ separation, vieneu, clone }) : p.points).map((t) => <li key={t} className="flex gap-2"><Check />{t}</li>)}
                </ul>
                <div className="mt-auto pt-6">
                  <Link href={href(user, p.path)} className={`${p.fresh ? 'btn-accent' : 'btn-ghost'} w-full justify-center`}>{p.cta}</Link>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

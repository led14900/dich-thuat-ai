import Link from 'next/link';
import ProductScene from '@/components/home/ProductScenes';
import { PlatformChips, PlatformBase } from '@/components/home/Platforms';

/**
 * Trang chủ: ba công cụ dịch trong một tài khoản (tài liệu, Cabin trực tiếp, lồng tiếng video).
 * Thuần server component; mỗi thẻ có cảnh động: linh vật nhỏ + quét tài liệu / nghe và dịch / video lồng tiếng.
 */

const href = (user, path) => (user ? path : `/login?callbackUrl=${encodeURIComponent(path)}`);

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" />
    </svg>
  );
}

const PRODUCTS = [
  {
    key: 'doc', title: 'Dịch tài liệu', tag: 'PDF · Word · Ảnh', img: 'doc', alt: 'Linh vật Dịch AI cầm kính lúp quét trang tài liệu, bản dịch hiện dần từng dòng', path: '/app', cta: 'Dịch tài liệu', more: '/dich-tai-lieu',
    desc: 'Tải file lên, nhận file Word đã dịch giữ nguyên bảng, tiêu đề và công thức.',
    points: ['Đọc được bản scan, ảnh chụp', 'Song ngữ 2 cột hoặc chỉ bản dịch', 'Dịch tiếp khi hết credit, không tính lại'],
  },
  {
    key: 'cabin', title: 'Dịch Cabin trực tiếp', tag: 'Micro · Âm thanh tab', img: 'cabin', alt: 'Linh vật Dịch AI đeo tai nghe, lời nói tiếng Anh được dịch và đọc lên bằng tiếng Việt', path: '/app/cabin', cta: 'Mở Dịch Cabin', more: '/dich-cabin',
    desc: 'Phiên dịch giọng nói ngay trên trình duyệt: họp, hội thảo, gọi video, xem livestream.',
    points: ['Nói vào micro, nghe AI đọc bản dịch', 'Thu âm thanh tab (Zoom, Meet, YouTube): phụ đề trực tiếp', 'Toàn màn hình, lưu lịch sử phiên'],
  },
  {
    key: 'video', title: 'Lồng tiếng video', tag: 'YouTube · File video', img: 'video', alt: 'Linh vật Dịch AI cầm micro lồng tiếng cho video, phụ đề đổi từ tiếng Anh sang tiếng Việt', path: '/app/video', cta: 'Thử lồng tiếng video', fresh: true, more: '/long-tieng-video',
    desc: 'Dán link YouTube hoặc tải video lên: chép lời, dịch phụ đề và lồng tiếng.',
  },
];

/** Điểm nổi bật của thẻ video theo tính năng máy chủ đang bật (không hứa tính năng đang tắt). */
function videoPoints({ separation, vieneu, clone }) {
  return [
    vieneu ? 'Giọng Việt - VieNeu, bạn duyệt cách phát âm từ tiếng Anh trước' : 'Giọng trình duyệt miễn phí hoặc giọng AI ghép sẵn',
    ...(vieneu && clone ? ['Đọc bằng giọng của bạn: ghi âm 8 giây và xác nhận'] : []),
    separation ? 'Tách nhạc nền, chỉnh riêng âm lượng nhạc và lời lồng tiếng' : 'Chỉnh riêng âm lượng tiếng gốc và lời lồng tiếng',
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
          Dùng chung số dư credit. Kết quả của bạn được lưu trên trình duyệt; máy chủ chỉ giữ tạm trong lúc xử lý rồi xoá.
        </p>
        {/* Điện thoại, máy tính bảng: vuốt ngang từng thẻ (trang ngắn hơn ~2/3); màn rộng: lưới 3 cột. */}
        <p className="mt-6 text-center text-xs text-muted lg:hidden">Vuốt ngang để xem cả ba công cụ</p>
        <div className="no-scrollbar -mx-3 mt-4 flex items-start snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-3 px-3 pb-3 pt-1 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:mt-10 lg:grid lg:grid-cols-3 lg:items-stretch lg:gap-5 lg:overflow-visible lg:px-0 lg:pb-0">
          {PRODUCTS.map((p, k) => {
            return (
              <article key={p.key} style={{ '--d': `${k * 110}ms` }}
                className={`reveal card group relative flex w-[86%] shrink-0 snap-start flex-col p-5 transition duration-300 sm:w-[58%] lg:w-auto lg:hover:-translate-y-1 hover:shadow-lg hover:shadow-ink/5 sm:p-6 ${p.fresh ? 'ring-2 ring-accent/40' : ''}`}>
                {p.fresh && <span className="badge absolute right-4 top-4 bg-accent-dark text-white">Mới</span>}
                <ProductScene name={p.key} label={p.alt} />
                <span className="eyebrow mt-5 self-start">{p.tag}</span>
                <h3 className="mt-1 text-xl font-bold">{p.title}</h3>
                <p className="mt-2 text-sm text-muted">{p.desc}</p>
                <ul className="mt-4 space-y-2 text-sm">
                  {(p.points || videoPoints({ separation, vieneu, clone })).map((t) => <li key={t} className="flex gap-2"><Check />{t}</li>)}
                </ul>
                <div className="mt-5 border-t border-line pt-4">
                  <p className="mb-2 text-xs font-semibold text-muted">Dùng với</p>
                  <PlatformChips k={p.key} />
                </div>
                <div className="mt-auto pt-6">
                  <Link href={href(user, p.path)} className={`${p.fresh ? 'btn-accent' : 'btn-ghost'} w-full justify-center`}>{p.cta}</Link>
                  {p.more && <Link href={p.more} className="mt-2 flex min-h-11 items-center justify-center text-sm font-medium text-accent-dark hover:underline">Tìm hiểu thêm</Link>}
                </div>
              </article>
            );
          })}
        </div>
        <PlatformBase />
      </div>
    </section>
  );
}

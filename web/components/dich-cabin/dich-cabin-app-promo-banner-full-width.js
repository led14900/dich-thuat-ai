import Link from 'next/link';
import { DichCabinLogo, DichCabinPlayButton, DICH_CABIN_PLAY_URL } from './dich-cabin-app-logo-features-and-store-link';

const CHIPS = ['Dịch giọng nói', 'Hội thoại 2 chiều', 'Chép lời họp', 'Biên bản họp', 'Camera dịch chữ'];

/**
 * Banner giới thiệu app Android "Dịch Cabin", tràn hết chiều ngang trang (nội dung canh theo khung .wrap như header).
 * Dịch Cabin là sản phẩm con của Dịch AI: banner dùng bảng màu chung (navy, teal); chỉ biểu tượng app giữ màu riêng như trên cửa hàng.
 */
const mb = (n) => `${(n / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;

/**
 * apk: { size } khi máy chủ đã có file APK (server/apps.js) thì hiện nút tải trực tiếp.
 * headingLevel: 1 khi banner là tiêu đề chính của trang (/dich-cabin), 2 khi nằm giữa trang chủ.
 * Nút "Dùng ngay trên web" mở Dịch Cabin bản web (/app/cabin), không cần cài app.
 */
export default function DichCabinAppPromoBanner({ showLearnMore = true, apk = null, apkUrl = '', headingLevel = 2 }) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <section aria-labelledby="dich-cabin-banner" className="relative overflow-hidden bg-ink text-white">
      <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-accent/25 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#2bbfb8]/15 blur-3xl" aria-hidden />
      <div className="wrap relative flex flex-col gap-8 py-12 sm:py-16 md:flex-row md:items-center md:gap-12">
        <DichCabinLogo size={150} className="h-[72px] w-[72px] shrink-0 rounded-2xl sm:h-[150px] sm:w-[150px] sm:rounded-[2rem] shadow-[0_20px_60px_rgba(4,16,32,.45)] ring-1 ring-white/10" />
        <div className="min-w-0 flex-1">
          <span className="eyebrow bg-white/10 text-[#5fd6cf] before:bg-[#2bbfb8]">Ứng dụng Android mới</span>
          <Heading id="dich-cabin-banner" className="mt-3 text-3xl font-bold sm:text-4xl">
            Dịch <span className="text-[#2bbfb8]">Cabin</span>
            <span className="mt-1 block text-lg font-medium text-white/75 sm:text-xl">Phiên dịch AI trực tiếp trong túi bạn</span>
          </Heading>
          <ul className="mt-5 flex flex-wrap gap-2">
            {CHIPS.map(c => (
              <li key={c} className="rounded-full border border-white/20 bg-white/5 px-3 py-1 text-sm font-medium text-white/90">{c}</li>
            ))}
          </ul>
          <div className="mt-7 flex flex-wrap gap-3">
            {apk && (
              <a href={apkUrl} download="DichCabin.apk" className="btn bg-white px-5 py-3 text-base text-ink hover:bg-paper">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v12M6 11l6 6 6-6M5 20h14" /></svg>
                Tải APK<span className="font-normal text-slate-500">· {mb(apk.size)}</span>
              </a>
            )}
            <Link href="/app/cabin" className="btn bg-accent-dark px-5 py-3 text-base text-white hover:bg-accent-deep">Dùng ngay trên web</Link>
            <DichCabinPlayButton />
            {showLearnMore && <Link href="/dich-cabin" className="btn border border-white/25 px-5 py-3 text-base text-white hover:bg-white/10">Tìm hiểu thêm</Link>}
          </div>
          {!DICH_CABIN_PLAY_URL && <p className="mt-3 text-sm text-white/60">Sắp có trên Google Play.</p>}
        </div>
        {/* Ảnh chụp app thật, chạm mép dưới banner; ẩn trên màn hẹp để nút tải lên ngay */}
        <div className="relative hidden w-[270px] shrink-0 self-stretch lg:block" aria-hidden>
          <div className="absolute inset-x-0 -bottom-16 top-0 overflow-hidden rounded-t-[2rem] border-[7px] border-b-0 border-[#0C1B1A] shadow-[0_20px_60px_rgba(4,16,32,.45)]">
            <img src="/img/dich-cabin-app-hoi-thoai.webp" alt="" width={540} height={960} loading="lazy" decoding="async" className="block h-auto w-full" />
          </div>
        </div>
      </div>
    </section>
  );
}

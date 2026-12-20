import Link from 'next/link';
import { listModels, estimateMicro, cheapestModelPromo } from '@/server/billing';
import { getSetting } from '@/server/db';
import { currentUser } from '@/components/currentUser.server';
import { price, BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';
import PromoBanner from '@/components/PromoBanner';
import HeroShowcase from '@/components/home/HeroShowcase';
import NetworkBg from '@/components/home/NetworkBg';
import Reveal from '@/components/home/Reveal';
import ProductSuite from '@/components/home/ProductSuite';
import Illustration from '@/components/Illustration';
import DichCabinAppPromoBanner from '@/components/dich-cabin/dich-cabin-app-promo-banner-full-width';
import Ecosystem from '@/components/home/Ecosystem';
import { dichCabinApk, DICH_CABIN_APK_URL } from '@/server/apps';
import { separationAvailable, vieneuAvailable, cloneAvailable, estimateVideoMicro } from '@/server/video';
import { IconFile, IconMic, IconVideo } from '@/components/Icons';

export const dynamic = 'force-dynamic';

// Biểu tượng nét mảnh cho từng ưu điểm (24×24, stroke = currentColor).
const ICONS = {
  lang: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  token: <><circle cx="12" cy="12" r="8" /><path d="M9.5 9.5c0-1 1-1.6 2.5-1.6s2.5.7 2.5 1.7c0 2.4-5 1.2-5 3.7 0 1 1 1.7 2.5 1.7s2.5-.6 2.5-1.6M12 6.5v1.4M12 16v1.5" /></>,
  shield: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></>,
};
const Ico = ({ name, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{ICONS[name]}</svg>
);

// Dải ngôn ngữ chạy ngang: minh hoạ dịch qua lại nhiều thứ tiếng.
// Đúng các ngôn ngữ có trong form dịch (server/ingest.js LANGUAGES), viết bằng chữ của chính ngôn ngữ đó.
const LANGS = ['Tiếng Việt', 'English', '简体中文', '繁體中文', '日本語', '한국어', 'Français', 'Deutsch', 'Español', 'Русский', 'ไทย', 'Bahasa Indonesia', 'ພາສາລາວ', 'ភាសាខ្មែរ', 'Português', 'Italiano', 'العربية', 'हिन्दी'];

/** Ưu điểm chung của cả ba công cụ (chi tiết từng công cụ ở trang riêng). */
const FEATURES = [
  ['lang', '18 ngôn ngữ, 18 chuyên ngành', 'Việt, Anh, Trung, Nhật, Hàn, Pháp, Đức… Dùng đúng thuật ngữ y khoa, pháp lý, kỹ thuật.'],
  ['clock', 'Không phải chờ hết', 'Tài liệu dịch từng trang, video xem ngay khi phần đầu xong, Cabin hiện phụ đề sau vài giây.'],
  ['token', 'Trả theo mức dùng', 'Một số dư credit cho cả ba công cụ. Không thuê bao, hết credit giữa chừng vẫn giữ phần đã xong.'],
  ['shield', 'Riêng tư', 'Kết quả lưu trên trình duyệt của bạn. Máy chủ chỉ giữ tạm trong lúc xử lý rồi xoá, không lưu lời nói.'],
];

/** Câu hỏi thường gặp: giá nạp, khuyến mại và thời hạn lưu lấy từ cài đặt hiện hành để không hứa sai. */
function buildFaq({ vnd, market, ttl }) {
  const promo = vnd > 0 && market > vnd ? ` Đang khuyến mại: 100 credit chỉ ${(100 * vnd).toLocaleString('vi-VN')}đ.` : '';
  return [
    ['Credit tính thế nào?', '1 credit = 1 USD chi phí AI, dùng chung cho cả ba công cụ. Tài liệu trừ theo trang đã dịch, Dịch Cabin theo phút phiên chạy, Lồng tiếng theo từng phần video đã xong. Luôn báo giá trước khi bắt đầu, không thuê bao.'],
    ['Hết credit giữa chừng thì sao?', 'Việc dịch tạm dừng, phần đã xong vẫn tải được. Nạp thêm rồi bấm "Dịch tiếp", phần đã làm không bị tính lại.'],
    ['Nạp credit thế nào?', `Quét mã VietQR ở trang Credit. Tiền về khoảng 1 phút là credit được cộng.${promo}`],
    ['Tài liệu, video có bị lưu trên máy chủ không?', `Không lâu. Máy chủ chỉ giữ tạm trong lúc xử lý rồi xoá; lời nói ở Dịch Cabin không lưu. Kết quả lưu trong trình duyệt của bạn. Nếu bạn đóng trang trước khi xong, bản dịch tài liệu được giữ tối đa ${ttl} giờ để chờ bạn mở lại.`],
    ['Dùng trên điện thoại được không?', 'Được. Mở Dịch AI bằng trình duyệt điện thoại và thêm vào màn hình chính để dùng như ứng dụng. Dịch Cabin còn có ứng dụng Android riêng.'],
  ];
}

const bonusText = (bonus) => (bonus / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

const steps = (bonus) => [
  ['1', 'Đăng nhập Gmail', bonus > 0 ? `Tặng ngay ${bonusText(bonus)} credit để dùng thử cả ba công cụ.` : 'Không cần mật khẩu riêng.'],
  ['2', 'Chọn việc cần dịch', 'Tải file lên, bật micro hoặc chia sẻ âm thanh tab, hay dán link YouTube.'],
  ['3', 'Nhận kết quả', 'File Word đã dịch, phụ đề trực tiếp, hoặc video có phụ đề và giọng lồng tiếng.'],
];

/** Giá ước tính 10 phút video theo kiểu giọng; null khi lồng tiếng video đang tạm dừng. */
function videoPrices(vieneu) {
  try {
    const d = 600;
    return {
      subs: estimateVideoMicro({ durationSec: d, voice: 'browser' }),
      ai: estimateVideoMicro({ durationSec: d, voice: 'ai' }),
      vieneu: vieneu ? estimateVideoMicro({ durationSec: d, voice: 'vieneu' }) : 0,
    };
  } catch { return null; }
}

const vndOf = (micro, vnd) => (vnd > 0 && micro > 0 ? `≈ ${Math.max(1, Math.round(micro / 1e6 * vnd)).toLocaleString('vi-VN')}đ` : '');

export default async function Home() {
  const user = await currentUser();
  const models = listModels({ enabledOnly: true });
  const bonus = Number(getSetting('signup_bonus_micro'));
  const vnd = Number(getSetting('vnd_per_credit'));
  const market = Number(getSetting('market_vnd_per_usd'));
  // Banner khuyến mại: số trang 100 credit dịch được với model rẻ nhất đang bật.
  const promo = { vndPerCredit: vnd, marketVnd: market, ...cheapestModelPromo() };
  const cta = user ? '/app' : '/login';
  const ttl = Math.max(1, Number(getSetting('result_ttl_hours')) || 24);
  const vieneu = vieneuAvailable();
  const video = { separation: separationAvailable(), vieneu, clone: vieneu && cloneAvailable() };
  const FAQ = buildFaq({ vnd, market, ttl });
  const STEPS = steps(bonus);
  const PAIRS = langPairs();
  // PDF chỉ dịch được bằng model đọc ảnh: "Rẻ nhất" tính trong các model đó.
  const perPage = models.filter(m => m.vision).map(m => estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }));
  const minPage = perPage.length ? Math.min(...perPage) : 0;
  const apk = dichCabinApk();
  const vp = videoPrices(vieneu);
  const cabinOn = getSetting('cabin_enabled') === '1';

  return (
    <main>
      <section className="relative overflow-hidden border-b border-line bg-white">
        <NetworkBg />
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="wrap relative grid items-center gap-10 py-10 sm:py-16 md:grid-cols-2 md:gap-12 md:py-20">
          <div className="min-w-0">
            <span className="eyebrow">Tài liệu · Cuộc họp · Video</span>
            <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Dịch AI cho<br /><span className="text-shine">tài liệu, giọng nói, video.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base text-muted sm:text-lg">
              Dịch file giữ nguyên định dạng, phiên dịch trực tiếp khi họp, lồng tiếng video YouTube.
              Một tài khoản, trả theo mức dùng.
            </p>
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-ink/80">
              {['18 ngôn ngữ', 'Không thuê bao', 'Kết quả lưu trên máy bạn'].map(t => (
                <li key={t} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />{t}</li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">{user ? 'Mở Dịch AI' : 'Dùng thử miễn phí'}</Link>
              <Link href="#bang-gia" className="btn-ghost px-6 py-3 text-base">Xem bảng giá</Link>
            </div>
            {bonus > 0 && !user && (
              <p className="mt-4 text-sm text-muted">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="-mt-0.5 mr-1.5 inline text-accent-dark" aria-hidden><path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-1.5-3-5-3-5-1s3 1 5 1zm0 0c1.5-3 5-3 5-1s-3 1-5 1z" /></svg>Đăng nhập Gmail, nhận <b className="text-accent-dark">{bonusText(bonus)} credit</b> dùng thử
                {promo.pageMicro > 0 && Math.floor(bonus / promo.pageMicro) >= 10 && <> (khoảng {(Math.floor(bonus / promo.pageMicro / 10) * 10).toLocaleString('vi-VN')} trang tài liệu với {promo.modelLabel})</>}.
              </p>
            )}
          </div>
          <div className="relative min-w-0">
            <div className="pointer-events-none absolute -inset-6 -z-0 rounded-[2rem] bg-gradient-to-br from-accent/15 via-transparent to-ink/10 blur-2xl" aria-hidden />
            <div className="relative"><HeroShowcase /></div>
            {/* Linh vật vẫy chào, ngồi trên mép phải khung minh hoạ (trang trí, trình đọc màn hình bỏ qua). */}
            <div className="pointer-events-none absolute -top-12 right-1 z-10 w-14 sm:-top-14 sm:right-3 sm:w-16 md:-top-[4.5rem] md:right-6 md:w-20" aria-hidden>
              <Illustration name="mascot" motion="wave" priority sizes="96px" className="relative h-auto w-full drop-shadow-md" />
                          </div>
          </div>
        </div>
      </section>

      <div className="marquee-wrap overflow-hidden border-b border-line bg-ink py-3 text-sm text-white/80">
        {/* Dải chạy chỉ để trang trí: trình đọc màn hình đọc câu tóm tắt thay vì từng cặp ngôn ngữ và mũi tên. */}
        <p className="sr-only">Dịch qua lại giữa 18 ngôn ngữ, gồm tiếng Việt, Anh, Trung, Nhật, Hàn, Pháp, Đức và nhiều ngôn ngữ khác.</p>
        <div className="marquee flex w-max gap-3" aria-hidden="true">
          {[...PAIRS, ...PAIRS].map(([a, b], k) => (
            <span key={k} className="flex shrink-0 items-center gap-2 whitespace-nowrap px-2">
              {a}<span className="text-accent">→</span>
              <b className="font-semibold text-white">{b}</b><span className="ml-3 text-white/25">•</span>
            </span>
          ))}
        </div>
      </div>

      <ProductSuite user={user} separation={video.separation} vieneu={video.vieneu} clone={video.clone} />

      <section className="relative overflow-hidden bg-white">
        <div className="wrap relative py-14 sm:py-20">
          <h2 className="reveal text-center text-3xl font-bold">Bắt đầu trong 3 bước<span className="h-bar" /></h2>
          <ol className="relative mt-10 grid gap-4 md:grid-cols-3 md:gap-6">
            {/* Đường nối giữa các bước, có chấm sáng chạy qua */}
            <div className="pointer-events-none absolute left-[16%] right-[16%] top-[2.6rem] hidden h-px bg-gradient-to-r from-line via-accent/50 to-line md:block" aria-hidden>
              <span className="travel-track"><span className="absolute -top-[3px] -left-[3px] h-[7px] w-[7px] rounded-full bg-accent shadow-[0_0_10px_2px_rgb(14_159_154/.6)]" /></span>
            </div>
            {STEPS.map(([n, t, d], k) => (
              <li key={n} style={{ '--d': `${k * 120}ms` }} className="reveal card relative flex gap-4 p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-ink/5 md:block md:p-6">
                <span className="float-y bubble relative grid h-9 w-9 shrink-0 place-items-center bg-ink font-bold text-white ring-4 ring-white" style={{ animationDelay: `${k * 0.4}s` }}>{n}</span>
                <div>
                  <h3 className="font-semibold md:mt-4">{t}</h3>
                  <p className="mt-1 text-sm text-muted">{d}</p>
                </div>
              </li>
            ))}
          </ol>

          {/* Ưu điểm chung: cùng mục với các bước để trang ngắn hơn. */}
          <h2 className="reveal mt-16 text-center text-2xl font-bold sm:text-3xl">Vì sao chọn {BRAND}<span className="h-bar" /></h2>
          <div className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(([icon, t, d], k) => (
              <div key={t} style={{ '--d': `${k * 90}ms` }} className="reveal group -m-3 flex gap-4 rounded-xl p-3 transition-colors duration-300 hover:bg-paper/80">
                <span style={{ '--d': `${k * 600}ms` }} className="icon-tile bubble grid h-11 w-11 shrink-0 place-items-center bg-accent/10 text-accent-deep transition duration-300 group-hover:-rotate-6 group-hover:scale-110 group-hover:bg-accent group-hover:text-white">
                  <Ico name={icon} />
                </span>
                <div>
                  <h3 className="font-semibold">{t}</h3>
                  <p className="mt-1 text-sm text-muted">{d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <DichCabinAppPromoBanner apk={apk} apkUrl={DICH_CABIN_APK_URL} />

      <section id="bang-gia" className="relative scroll-mt-20 overflow-hidden">
        <div className="blob pointer-events-none absolute left-1/2 top-24 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="wrap relative py-14 sm:py-20">
        <h2 className="reveal text-center text-3xl font-bold">Bảng giá<span className="h-bar" /></h2>
        <p className="reveal mx-auto mt-3 max-w-2xl text-center text-muted">
          1 credit = 1 USD chi phí AI, dùng chung cho cả ba công cụ. Không thuê bao: dùng bao nhiêu trừ bấy nhiêu, luôn báo giá trước khi bắt đầu.
        </p>
        <div className="reveal mx-auto mt-6 max-w-xl"><PromoBanner {...promo} /></div>
        <div className="no-scrollbar -mx-3 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-3 px-3 pb-3 pt-1 sm:-mx-6 sm:scroll-px-6 sm:px-6 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 md:pb-0">
          <div style={{ '--d': '0ms' }} className="reveal card flex w-[80%] shrink-0 snap-start flex-col p-5 sm:w-[55%] md:w-auto">
            <div className="flex items-center gap-2 font-semibold"><IconFile width={18} height={18} className="text-accent-deep" />Dịch tài liệu</div>
            <p className="mt-3 text-2xl font-bold text-accent-dark">từ ~{price(minPage)}</p>
            <p className="text-sm text-muted">mỗi trang A4 {vndOf(minPage, vnd) && <>({vndOf(minPage, vnd)})</>}</p>
            <p className="mt-3 text-sm text-muted">Trừ theo token thật của từng trang, tuỳ model bạn chọn.</p>
            <Link href="/dich-tai-lieu#gia" className="mt-auto flex min-h-11 items-end pt-3 text-sm font-semibold text-accent-dark hover:underline">Giá từng model →</Link>
          </div>
          <div style={{ '--d': '100ms' }} className="reveal card flex w-[80%] shrink-0 snap-start flex-col p-5 sm:w-[55%] md:w-auto">
            <div className="flex items-center gap-2 font-semibold"><IconMic width={18} height={18} className="text-accent-deep" />Dịch Cabin</div>
            <p className="mt-3 text-2xl font-bold text-accent-dark">theo phút</p>
            <p className="text-sm text-muted">{cabinOn ? 'đơn giá hiện ngay trước khi bấm Bắt đầu' : 'đang tạm dừng'}</p>
            <p className="mt-3 text-sm text-muted">Chỉ tính thời gian phiên đang chạy. Dừng lúc nào thì thôi tính lúc đó.</p>
            <Link href="/dich-cabin" className="mt-auto flex min-h-11 items-end pt-3 text-sm font-semibold text-accent-dark hover:underline">Tìm hiểu Dịch Cabin →</Link>
          </div>
          <div style={{ '--d': '200ms' }} className="reveal card flex w-[80%] shrink-0 snap-start flex-col p-5 sm:w-[55%] md:w-auto">
            <div className="flex items-center gap-2 font-semibold"><IconVideo width={18} height={18} className="text-accent-deep" />Lồng tiếng video</div>
            {vp ? (
              <>
                <p className="mt-3 text-2xl font-bold text-accent-dark">~{price(vp.subs)}</p>
                <p className="text-sm text-muted">10 phút video, phụ đề + giọng trình duyệt {vndOf(vp.subs, vnd) && <>({vndOf(vp.subs, vnd)})</>}</p>
                <p className="mt-3 text-sm text-muted">Giọng AI từ ~{price(vp.ai)}. Video có phụ đề sẵn trên YouTube thì rẻ hơn.</p>
              </>
            ) : <p className="mt-3 text-sm text-muted">Đang tạm dừng.</p>}
            <Link href="/long-tieng-video#gia" className="mt-auto flex min-h-11 items-end pt-3 text-sm font-semibold text-accent-dark hover:underline">Giá theo từng giọng →</Link>
          </div>
        </div>
        <div className="reveal mt-10 text-center">
          <Link href={cta} className="btn-accent shine overflow-hidden px-6 py-3 text-base">{user ? 'Mở Dịch AI' : 'Dùng thử miễn phí'}</Link>
        </div>
        </div>
      </section>

      <Ecosystem apk={apk} apkUrl={DICH_CABIN_APK_URL} />

      <section id="hoi-dap" className="scroll-mt-20 border-t border-line bg-white">
        <div className="mx-auto max-w-3xl px-4 py-20">
          <h2 className="reveal text-center text-3xl font-bold">Câu hỏi thường gặp<span className="h-bar" /></h2>
          <div className="mt-10 divide-y divide-line">
            {FAQ.map(([q, a], k) => (
              <details key={q} style={{ '--d': `${k * 60}ms` }} className="reveal group py-5">
                {/* Safari không ẩn tam giác mặc định chỉ bằng list-none: ẩn thêm ::-webkit-details-marker. */}
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
                  {q}<span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-accent-deep transition duration-300 group-open:rotate-45 group-open:bg-accent-dark group-open:text-white group-hover:scale-110">+</span>
                </summary>
                <p className="faq-a mt-3 text-muted">{a}</p>
              </details>
            ))}
          </div>
          <div className="reveal mt-8 rounded-xl bg-paper p-4 text-center text-sm">
            <p className="text-muted">Xem thêm câu hỏi theo công cụ</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <Link href="/dich-tai-lieu#hoi-dap" className="btn-ghost min-h-10 px-4 text-sm">Dịch tài liệu</Link>
              <Link href="/long-tieng-video#hoi-dap" className="btn-ghost min-h-10 px-4 text-sm">Lồng tiếng video</Link>
              <Link href="/dich-cabin" className="btn-ghost min-h-10 px-4 text-sm">Dịch Cabin</Link>
            </div>
          </div>
        </div>
      </section>

      {/* Lời mời cuối trang: khối navy dáng bong bóng thoại (góc dưới trái nhỏ như đuôi chữ D của logo). */}
      <section className="wrap pt-14 sm:pt-20">
        <div className="reveal relative overflow-hidden rounded-[2rem] rounded-bl-lg bg-ink px-6 py-10 text-white sm:px-12 sm:py-14">
          <div className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-accent/30 blur-3xl" aria-hidden />
          <div className="relative grid items-center gap-8 md:grid-cols-[1fr_auto]">
            <div className="min-w-0">
              <h2 className="text-2xl font-bold leading-snug sm:text-4xl sm:leading-snug">Dịch tài liệu, cuộc họp, video.<br /><span className="text-[#2bbfb8]">Bắt đầu trong một phút.</span></h2>
              <p className="mt-4 max-w-xl text-white/75">
                {bonus > 0 && !user ? `Đăng nhập Gmail, nhận ${bonusText(bonus)} credit dùng thử cho cả ba công cụ.` : 'Một số dư credit cho cả ba công cụ, luôn báo giá trước khi bắt đầu.'}
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link href={cta} className="btn bg-white px-6 py-3 text-base text-ink hover:bg-paper">{user ? 'Mở Dịch AI' : 'Dùng thử miễn phí'}</Link>
                <Link href="#bang-gia" className="btn border border-white/25 px-6 py-3 text-base text-white hover:bg-white/10">Xem bảng giá</Link>
              </div>
            </div>
            <div className="pointer-events-none hidden w-40 md:block lg:w-48" aria-hidden>
              <Illustration name="mascot" motion="bob" sizes="192px" className="h-auto w-full drop-shadow-xl" />
            </div>
          </div>
        </div>
      </section>

      <Reveal />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(FAQ, bonus) }} />
    </main>
  );
}

/**
 * Cặp ngôn ngữ cho dải chạy ngang, xáo ngẫu nhiên mỗi lần tải trang:
 * mỗi thứ tiếng có một cặp sang Việt, một cặp từ Việt sang, thêm vài cặp giữa hai ngôn ngữ khác.
 */
function langPairs() {
  const [vi, ...others] = LANGS;
  const pick = (arr, not) => { let x; do { x = arr[Math.floor(Math.random() * arr.length)]; } while (x === not); return x; };
  const pairs = [
    ...others.map(l => [l, vi]),
    ...others.map(l => [vi, l]),
    ...others.slice(0, 10).map(l => [l, pick(others, l)]),
  ];
  for (let k = pairs.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [pairs[k], pairs[j]] = [pairs[j], pairs[k]]; }
  return pairs;
}

/** Dữ liệu có cấu trúc: tổ chức, website, ứng dụng web và câu hỏi thường gặp. */
function jsonLd(FAQ, bonus) {
  const site = siteUrl();
  const org = `${site}/#org`;
  const data = [
    {
      // Thực thể thương hiệu: công cụ tìm kiếm và trợ lý AI gắn đúng tên, logo, trang Dịch Cabin vào một chủ thể.
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': org,
      name: BRAND,
      alternateName: `${BRAND} – Airender`,
      url: site,
      logo: `${site}/icon-512.png`,
      parentOrganization: { '@type': 'Organization', name: 'Airender' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${site}/#website`,
      name: BRAND,
      url: site,
      inLanguage: 'vi',
      publisher: { '@id': org },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: BRAND,
      url: site,
      publisher: { '@id': org },
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      inLanguage: 'vi',
      description: 'Dịch tài liệu PDF, Word, ảnh giữ nguyên định dạng; phiên dịch giọng nói trực tiếp; lồng tiếng video YouTube có phụ đề và giọng đọc. Trả theo mức dùng.',
      // Chỉ khai báo giá 0 khi thật sự có credit dùng thử miễn phí; dịch vụ còn lại tính theo lượng dùng.
      ...(bonus > 0 ? { offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: 'Đăng ký miễn phí, tặng credit dùng thử; sau đó trả theo lượng dùng, không thuê bao' } } : {}),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
  ];
  // Chặn "</script>" lọt vào chuỗi JSON.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

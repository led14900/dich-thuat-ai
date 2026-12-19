import Link from 'next/link';
import { listModels, estimateMicro, cheapestModelPromo } from '@/server/billing';
import { getSetting } from '@/server/db';
import { currentUser } from '@/components/currentUser.server';
import { price, usd, BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';
import PromoBanner from '@/components/PromoBanner';
import LiveDemo from '@/components/home/LiveDemo';
import NetworkBg from '@/components/home/NetworkBg';
import Reveal from '@/components/home/Reveal';
import TargetCycle from '@/components/home/TargetCycle';
import ProductSuite from '@/components/home/ProductSuite';
import DichCabinAppPromoBanner from '@/components/dich-cabin/dich-cabin-app-promo-banner-full-width';
import Ecosystem from '@/components/home/Ecosystem';
import { dichCabinApk, DICH_CABIN_APK_URL } from '@/server/apps';
import { separationAvailable, vieneuAvailable, cloneAvailable } from '@/server/video';

export const dynamic = 'force-dynamic';

// Biểu tượng nét mảnh cho từng tính năng (24×24, stroke = currentColor).
const ICONS = {
  layout: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16M3 9h18" /></>,
  math: <><path d="M4 6h7M7.5 3v6M14 5l6 6M20 5l-6 6M4 17h7M15 15.5h5M15 18.5h5" /></>,
  domain: <><path d="M12 3l8 4-8 4-8-4 8-4z" /><path d="M4 12l8 4 8-4M4 17l8 4 8-4" /></>,
  scan: <><path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3" /><path d="M4 12h16" /></>,
  token: <><circle cx="12" cy="12" r="8" /><path d="M9.5 9.5c0-1 1-1.6 2.5-1.6s2.5.7 2.5 1.7c0 2.4-5 1.2-5 3.7 0 1 1 1.7 2.5 1.7s2.5-.6 2.5-1.6M12 6.5v1.4M12 16v1.5" /></>,
  shield: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></>,
  video: <><rect x="2" y="5" width="14" height="14" rx="2" /><path d="m16 10 6-3v10l-6-3M6 15h6" /></>,
};
const Ico = ({ name, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{ICONS[name]}</svg>
);
const FEATURE_ICON = ['layout', 'math', 'domain', 'scan', 'token', 'shield'];

// Dải ngôn ngữ chạy ngang: minh hoạ dịch qua lại nhiều thứ tiếng.
// Đúng các ngôn ngữ có trong form dịch (server/ingest.js LANGUAGES), viết bằng chữ của chính ngôn ngữ đó.
const LANGS = ['Tiếng Việt', 'English', '简体中文', '繁體中文', '日本語', '한국어', 'Français', 'Deutsch', 'Español', 'Русский', 'ไทย', 'Bahasa Indonesia', 'ພາສາລາວ', 'ភាសាខ្មែរ', 'Português', 'Italiano', 'العربية', 'हिन्दी'];

const FEATURES = [
  ['Giữ định dạng', 'Tiêu đề, bảng, danh sách giữ nguyên trong file Word. Chọn song ngữ 2 cột, xen kẽ, hoặc chỉ bản dịch.'],
  ['Dịch cả công thức toán', 'Công thức trong PDF, ảnh được đọc thành LaTeX và giữ nguyên khi dịch. File Word ra phương trình thật, bấm vào sửa được.'],
  ['18 chuyên ngành', 'Y khoa, pháp lý, tài chính, kỹ thuật, logistics, xây dựng... dùng đúng thuật ngữ.'],
  ['Dịch được bản scan', 'PDF scan, ảnh chụp bằng điện thoại vẫn dịch được.'],
  ['Trả theo token', 'Không thuê bao. Hết credit giữa chừng vẫn tải được phần đã dịch.'],
  ['Máy chủ không giữ tài liệu', 'File gốc xoá ngay khi dịch xong. Bản dịch lưu trên trình duyệt của bạn.'],
];

/** Câu hỏi thường gặp: giá nạp, khuyến mại và thời hạn lưu lấy từ cài đặt hiện hành để không hứa sai. */
function buildFaq({ vnd, market, ttl, video }) {
  const promo = vnd > 0 && market > vnd ? ` Đang khuyến mại: 100 credit chỉ ${(100 * vnd).toLocaleString('vi-VN')}đ.` : '';
  return [
    ['Dịch được file gì?', 'PDF (cả bản scan), Word .docx, ảnh JPG/PNG/WEBP, TXT, hoặc văn bản dán vào. Bạn nhận về file Word và Markdown.'],
    ['Có giữ định dạng không?', 'Có. Tiêu đề, bảng, danh sách, chữ đậm nghiêng giữ nguyên. Với PDF và ảnh, mỗi trang gốc thành một trang Word, chân trang ghi số trang gốc để đối chiếu.'],
    ['Tài liệu có công thức toán thì sao?', 'Công thức được đọc thành LaTeX ($…$, $$…$$), chỉ phần chữ được dịch. Trong file Word, công thức là phương trình thật như khi gõ bằng Insert → Equation. File Markdown giữ nguyên LaTeX, mở bằng Obsidian, Typora, VS Code hay GitHub sẽ thấy công thức.'],
    ['Có dịch được video không?', 'Có, ở mục Thuyết minh video: dán link YouTube hoặc tải file video/âm thanh lên để nhận phụ đề đã dịch và giọng thuyết minh. Không hỗ trợ Netflix và dịch vụ có DRM; với các phim này hãy dùng Dịch Cabin âm thanh tab.'],
    ['Thuyết minh video nghe có giống phim lồng tiếng không?', [
      'Giọng thuyết minh được ghép vào video, khi xem bạn tự kéo to nhỏ tiếng gốc và giọng thuyết minh cho hợp phòng họp, loa hay tai nghe.',
      video.separation ? ' Chọn "Tách nhạc nền" để bỏ giọng nói gốc, giữ nhạc và tiếng động như phim lồng tiếng (chậm hơn vì máy chủ xử lý bằng CPU).' : '',
      video.vieneu ? ' Khi dịch sang tiếng Việt có thêm Giọng Việt tự nhiên VieNeu: AI gợi ý cách đọc từ tiếng Anh, tên riêng để bạn duyệt và lưu vào từ điển riêng; phụ đề giữ nguyên chữ gốc.' : '',
      video.clone ? ' Bạn cũng có thể ghi âm 8 giây để thuyết minh bằng chính giọng mình.' : '',
    ].join('')],
    ['Dịch Cabin trên web là gì?', 'Phiên dịch giọng nói trực tiếp ngay trên trình duyệt. Nói vào micro để AI đọc bản dịch, hoặc thu âm thanh của một tab (Zoom, Google Meet, YouTube) để xem phụ đề dịch trực tiếp. Lời nói không lưu trên máy chủ; lịch sử phiên lưu trên trình duyệt của bạn.'],
    ['Credit tính thế nào?', '1 credit = 1 USD chi phí AI. Mỗi trang trừ theo token thật: (token vào × giá vào + token ra × giá ra) / 1.000.000, với giá tính theo 1 triệu token như bảng giá. Không thuê bao.'],
    ['Hết credit giữa chừng thì sao?', 'Việc dịch tạm dừng, phần đã xong vẫn tải được. Nạp thêm rồi bấm "Dịch tiếp", trang đã dịch không bị tính lại.'],
    ['Nạp credit thế nào?', `Quét mã VietQR ở trang Credit. Tiền về khoảng 1 phút là credit được cộng.${promo}`],
    ['Tài liệu có bị lưu trên máy chủ không?', `Không lâu. File gốc bị xoá ngay khi dịch xong. Bản dịch được tải về lưu trong trình duyệt của bạn (IndexedDB), sau đó máy chủ xoá luôn. Nếu bạn đóng trang trước khi dịch xong, máy chủ giữ bản dịch tối đa ${ttl} giờ để chờ bạn mở lại. Muốn xem lại, hãy mở bằng đúng trình duyệt đó; bản đã lưu trong trình duyệt bạn tự xoá được bất cứ lúc nào.`],
  ];
}

const bonusText = (bonus) => (bonus / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

const steps = (bonus) => [
  ['1', 'Đăng nhập Gmail', bonus > 0 ? `Tặng ngay ${bonusText(bonus)} credit để dịch thử.` : 'Không cần mật khẩu riêng.'],
  ['2', 'Tải file lên', 'Chọn ngôn ngữ, kiểu bản dịch và model.'],
  ['3', 'Tải bản dịch', 'Nhận file Word và Markdown. Credit trừ theo token đã dùng.'],
];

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
  const video = { separation: separationAvailable(), vieneu: vieneuAvailable(), clone: vieneuAvailable() && cloneAvailable() };
  const FAQ = buildFaq({ vnd, market, ttl, video });
  const STEPS = steps(bonus);
  const PAIRS = langPairs();
  // PDF chỉ dịch được bằng model đọc ảnh: "Rẻ nhất" tính trong các model đó.
  const perPage = models.filter(m => m.vision).map(m => estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }));
  const minPage = perPage.length ? Math.min(...perPage) : 0;
  const maxPage = Math.max(1, ...perPage);
  const apk = dichCabinApk();

  return (
    <main>
      <section className="relative overflow-hidden border-b border-line bg-white">
        <NetworkBg />
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="wrap relative grid items-center gap-10 py-10 sm:py-16 md:grid-cols-2 md:gap-12 md:py-20">
          <div className="min-w-0">
            <span className="badge bg-accent/10 text-accent-deep">Tài liệu · Giọng nói · Video</span>
            <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Dịch tài liệu bằng AI,<br /><span className="text-shine">giữ nguyên định dạng.</span>
            </h1>
            <p className="mt-5 text-base text-muted sm:text-lg">
              Tải PDF hay Word lên rồi nhận về file Word đã dịch, bảng và tiêu đề vẫn nằm đúng chỗ như bản gốc.
            </p>
            <LangFlow />
            <PromoBanner {...promo} className="mt-6 max-w-md" />
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Dịch tài liệu ngay</Link>
              <Link href="#bang-gia" className="btn-ghost px-6 py-3 text-base">Xem bảng giá</Link>
            </div>
            <p className="mt-4 text-sm text-muted">
              <span className="badge mr-1.5 bg-accent text-white">Mới</span>
              <Link href="#cong-cu" className="font-medium text-accent-dark hover:underline">
                {video.clone ? 'Thuyết minh video bằng chính giọng của bạn' : video.vieneu ? 'Thuyết minh video giọng Việt, tách nhạc nền' : video.separation ? 'Thuyết minh video: tách nhạc nền, chỉnh âm lượng' : 'Thuyết minh video YouTube và Dịch Cabin trực tiếp'}
              </Link>
            </p>
            {bonus > 0 && !user && (
              <p className="mt-4 text-sm text-muted">
                🎁 Đăng nhập Gmail, nhận <b className="text-accent-dark">{bonusText(bonus)} credit</b> dịch thử
                {promo.pageMicro > 0 && Math.floor(bonus / promo.pageMicro) >= 10 && <> (khoảng {(Math.floor(bonus / promo.pageMicro / 10) * 10).toLocaleString('vi-VN')} trang với {promo.modelLabel})</>}.
              </p>
            )}
          </div>
          <div className="relative min-w-0">
            <div className="pointer-events-none absolute -inset-6 -z-0 rounded-[2rem] bg-gradient-to-br from-accent/15 via-transparent to-ink/10 blur-2xl" aria-hidden />
            <div className="relative"><LiveDemo /></div>
          </div>
        </div>
      </section>

      <div className="marquee-wrap overflow-hidden border-b border-line bg-ink py-3 text-sm text-white/80">
        {/* Dải chạy chỉ để trang trí: trình đọc màn hình đọc câu tóm tắt thay vì từng cặp ngôn ngữ và mũi tên. */}
        <p className="sr-only">Dịch qua lại giữa 18 ngôn ngữ, gồm tiếng Việt, Anh, Trung, Nhật, Hàn, Pháp, Đức và nhiều ngôn ngữ khác.</p>
        <div className="marquee flex w-max gap-3" aria-hidden="true">
          {[...PAIRS, ...PAIRS].map(([a, b], k) => (
            <span key={k} className="flex shrink-0 items-center gap-2 whitespace-nowrap px-2">
              {a}<svg viewBox="0 0 20 10" className="h-2.5 w-5 text-accent" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M1 5h17M14 1l4 4-4 4" /></svg>
              <b className="font-semibold text-white">{b}</b><span className="ml-3 text-white/25">•</span>
            </span>
          ))}
        </div>
      </div>

      <ProductSuite user={user} separation={video.separation} vieneu={video.vieneu} clone={video.clone} />

      <section className="wrap py-14 sm:py-20">
        <h2 className="reveal text-center text-3xl font-bold">Dịch tài liệu: 3 bước là xong<span className="h-bar" /></h2>
        <div className="relative mt-10 grid gap-6 md:grid-cols-3">
          {/* Đường nối giữa các bước, có chấm sáng chạy qua */}
          <div className="pointer-events-none absolute left-[16%] right-[16%] top-[2.6rem] hidden h-px bg-gradient-to-r from-line via-accent/50 to-line md:block" aria-hidden>
            <span className="travel-track"><span className="absolute -top-[3px] -left-[3px] h-[7px] w-[7px] rounded-full bg-accent shadow-[0_0_10px_2px_rgb(14_159_154/.6)]" /></span>
          </div>
          {STEPS.map(([n, t, d], k) => (
            <div key={n} style={{ '--d': `${k * 120}ms` }} className="reveal card relative p-6 transition duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-ink/5">
              <span className="float-y relative grid h-9 w-9 place-items-center rounded-full bg-ink font-bold text-white ring-4 ring-white" style={{ animationDelay: `${k * 0.4}s` }}>{n}</span>
              <h3 className="mt-4 font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="relative overflow-hidden border-y border-line bg-white">
        <div className="dot-grid pointer-events-none absolute inset-0" aria-hidden />
        <div className="blob pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="blob pointer-events-none absolute -right-24 bottom-0 h-72 w-72 rounded-full bg-ink/5 blur-3xl" style={{ animationDelay: '-8s' }} aria-hidden />
        <div className="wrap relative py-14 sm:py-20">
          <h2 className="reveal text-center text-3xl font-bold">Làm được gì<span className="h-bar" /></h2>
          <div className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-3">
            {FEATURES.map(([t, d], k) => (
              <div key={t} style={{ '--d': `${k * 90}ms` }} className="reveal group -m-3 flex gap-4 rounded-xl p-3 transition-colors duration-300 hover:bg-paper/80">
                <span style={{ '--d': `${k * 600}ms` }} className="icon-tile grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent-deep transition duration-300 group-hover:-rotate-6 group-hover:scale-110 group-hover:bg-accent group-hover:text-white">
                  <Ico name={FEATURE_ICON[k]} />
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
        <h2 className="reveal text-center text-3xl font-bold">Bảng giá theo model<span className="h-bar" /></h2>
        <p className="reveal mx-auto mt-3 max-w-2xl text-center text-muted">
          Credit trừ đúng chi phí token: <i>(token vào × giá vào + token ra × giá ra) / 1.000.000</i>, giá tính theo 1 triệu token.
          Giá mỗi trang ước tính cho trang A4 nhiều chữ, dịch song ngữ.
        </p>
        <div className="reveal mx-auto mt-6 max-w-xl"><PromoBanner {...promo} /></div>
        <div className="reveal card mt-10 overflow-x-auto shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-3 sm:px-5">Model</th><th className="hidden px-5 py-3 sm:table-cell">Giá vào / 1M token</th><th className="hidden px-5 py-3 sm:table-cell">Giá ra / 1M token</th><th className="px-4 py-3 text-right sm:px-5 sm:text-left">≈ mỗi trang</th></tr>
            </thead>
            <tbody>
              {models.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-muted">Đang cập nhật bảng giá.</td></tr>}
              {models.map((m, k) => { const page = estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }); return (
                <tr key={m.id} style={{ '--d': `${k * 70}ms` }} className="reveal border-t border-line transition-colors hover:bg-accent/5">
                  <td className="px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">{m.label}
                      {!m.vision && <span className="badge bg-paper text-muted">Chỉ văn bản</span>}
                      {m.vision && page === minPage && <span className="badge gap-1.5 bg-accent/15 text-accent-deep"><span className="live-dot h-1.5 w-1.5 rounded-full bg-accent" />Rẻ nhất</span>}
                    </div><div className="text-xs text-muted">{m.description}</div>
                    <div className="text-xs text-muted sm:hidden">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</div>
                  </td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.input_price_per_m)}</td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.output_price_per_m)}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-right sm:px-5 sm:text-left">
                    <div className="font-semibold text-accent-dark">~{price(page)}</div>
                    <div className="ml-auto mt-1 h-1 w-24 overflow-hidden rounded-full bg-line sm:ml-0" aria-hidden>
                      <div className="price-bar h-full rounded-full bg-gradient-to-r from-accent to-ink-2" style={{ width: `${Math.min(100, Math.max(8, Math.round(Math.sqrt(page / maxPage) * 100)))}%` /* căn bậc hai: model rẻ vẫn thấy thanh */ }} />
                    </div>
                    {/* Làm tròn lên tối thiểu 1đ chỉ khi có phí: model giá 0 không hiện "≈ 1đ". */}
                    {vnd > 0 && <div className="text-xs text-muted">≈ {(page > 0 ? Math.max(1, Math.round(page / 1e6 * vnd)) : 0).toLocaleString('vi-VN')}đ</div>}
                  </td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        <div className="reveal mt-10 text-center">
          <Link href={cta} className="btn-accent shine overflow-hidden px-6 py-3 text-base">Bắt đầu dịch</Link>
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
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
                  {q}<span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-accent-deep transition duration-300 group-open:rotate-45 group-open:bg-accent-dark group-open:text-white group-hover:scale-110">+</span>
                </summary>
                <p className="faq-a mt-3 text-muted">{a}</p>
              </details>
            ))}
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

/** Chuỗi ngôn ngữ nguồn bay vào "lõi AI" rồi ra Tiếng Việt. */
function LangFlow() {
  const src = ['EN', '中', '日', '한', 'FR'];
  return (
    <div className="mt-6 flex items-center gap-2 sm:gap-3" aria-hidden>
      <div className="flex -space-x-1.5">
        {src.map((l, k) => (
          <span key={l} className="float-y grid h-8 w-8 place-items-center rounded-full border border-line bg-white text-[11px] font-bold text-ink shadow-sm" style={{ animationDelay: `${k * 0.25}s` }}>{l}</span>
        ))}
      </div>
      <span className="relative h-px w-8 bg-line sm:w-12"><span className="travel-track"><span className="absolute -top-[2px] -left-[2px] h-[5px] w-[5px] rounded-full bg-accent" /></span></span>
      <span className="relative grid h-10 w-10 place-items-center rounded-full bg-ink text-white">
        <span className="orbit absolute inset-0 rounded-full border border-dashed border-accent/70" />
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4L12 3zM18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" /></svg>
      </span>
      <span className="relative h-px w-8 bg-line sm:w-12"><span className="travel-track" style={{ animationDelay: '1.3s' }}><span className="absolute -top-[2px] -left-[2px] h-[5px] w-[5px] rounded-full bg-accent" /></span></span>
      <TargetCycle />
      <span className="ml-1 hidden text-xs text-muted sm:inline">18 ngôn ngữ</span>
    </div>
  );
}

/** Dữ liệu có cấu trúc cho Google: ứng dụng web + câu hỏi thường gặp. */
function jsonLd(FAQ, bonus) {
  const site = siteUrl();
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: BRAND,
      url: site,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      inLanguage: 'vi',
      description: 'Dịch tài liệu PDF, Word, ảnh chụp bằng AI, giữ nguyên định dạng và công thức toán. Trả theo token thật.',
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

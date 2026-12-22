import Link from 'next/link';
import { currentUser } from '@/components/currentUser.server';
import DichCabinAppPromoBanner from '@/components/dich-cabin/dich-cabin-app-promo-banner-full-width';
import { dichCabinApk, DICH_CABIN_APK_URL } from '@/server/apps';
import { DICH_CABIN_FEATURES } from '@/components/dich-cabin/dich-cabin-app-logo-features-and-store-link';
import { getSetting } from '@/server/db';
import { cabinSettings } from '@/server/cabin/settings';
import { liveModels, quote, quoteTab } from '@/server/cabin/live-models';
import { CABIN_LANGUAGES } from '@/server/cabin/protocol';
import { price, BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';
import Illustration from '@/components/Illustration';

// Trang giới thiệu công khai của Dịch Cabin: bản web trước, app Android là một mục bên dưới.
const TITLE = 'Dịch Cabin: phiên dịch AI trực tiếp trên trình duyệt';
const DESCRIPTION = 'Phiên dịch cuộc họp, lớp học, livestream theo thời gian thực từ micro hoặc âm thanh tab Zoom, Google Meet, YouTube. Phụ đề song ngữ, 18 ngôn ngữ, tính tiền theo phút.';
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/dich-cabin' },
  // Khai báo lại: openGraph/twitter của trang ghi đè cả khối của layout, không gộp.
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/dich-cabin', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

export const dynamic = 'force-dynamic';

const APP = '/app/cabin';
const MINUTES = 30;
const vndOf = (micro, vnd) => (vnd > 0 && micro > 0 ? `≈ ${Math.max(1, Math.round(micro / 1e6 * vnd)).toLocaleString('vi-VN')}đ` : '');

/** Giá mỗi phút đúng như lúc bấm Bắt đầu. Cổng AI chậm hoặc lỗi thì trả null, trang vẫn hiện ngay. */
async function cabinPrices(settings) {
  if (settings.cabin_enabled !== '1') return null;
  try {
    const models = await Promise.race([
      liveModels(),
      new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2500)),
    ]);
    const mic = quote(models, settings)?.credit_micro_per_min;
    const tab = quoteTab(models, settings)?.credit_micro_per_min ?? mic;
    return mic ? { mic, tab } : null;
  } catch { return null; }
}

const STEPS = [
  ['Chọn nguồn âm thanh', 'Micro khi họp trực tiếp, hoặc âm thanh của một tab: Zoom, Google Meet, YouTube, livestream.'],
  ['Chọn ngôn ngữ đích', 'Bạn thấy giá mỗi phút trước khi bấm Bắt đầu.'],
  ['Đọc và nghe bản dịch', 'Lời gốc và bản dịch hiện cạnh nhau. Bật giọng đọc nếu muốn nghe.'],
];

const FEATURES = [
  ['Âm thanh tab', 'Dịch thẳng tiếng của tab đang phát. Lời gốc hiện ngay, bản dịch theo từng câu.'],
  ['Phiên dịch qua micro', 'Đặt máy cạnh người nói, bản dịch hiện theo từng câu và được đọc thành tiếng.'],
  ['Phụ đề toàn màn hình', 'Chữ lớn trên nền tối, dùng được khi trình chiếu cho cả phòng.'],
  ['Lưu lại buổi nói', 'Kết thúc phiên, bản ghi song ngữ được lưu trong trình duyệt của bạn.'],
];

const faq = (maxMin) => [
  ['Dịch Cabin dùng được với Zoom, Google Meet không?', 'Có, khi bạn mở cuộc họp trong một tab trình duyệt trên máy tính. Chọn nguồn “Âm thanh tab”, chọn tab đó và tick “Chia sẻ âm thanh tab”.'],
  ['Trên điện thoại dùng được không?', 'Có, với nguồn micro. Thu âm thanh tab chỉ có trên trình duyệt máy tính.'],
  ['Có phải cài gì không?', 'Không. Bản web chạy ngay trong trình duyệt. App Android là lựa chọn thêm nếu bạn cần camera dịch chữ hoặc biên bản họp.'],
  ['Tính tiền thế nào?', `Theo phút, trả trước từng phút và hoàn lại phần chưa dùng của phút cuối theo khối 10 giây. Mỗi phiên tối đa ${maxMin} phút; hết phiên bạn mở phiên mới.`],
  ['Lời nói có bị lưu lại không?', 'Máy chủ không lưu âm thanh hay lời nói. Âm thanh được chuyển tới dịch vụ AI để dịch; bản ghi chỉ nằm trong trình duyệt của bạn.'],
  ['Dịch có thay được phiên dịch viên không?', 'Phù hợp để nghe hiểu cuộc họp, bài giảng, livestream. Với hợp đồng, y tế, pháp lý, bạn nên có người kiểm tra lại.'],
];

export default async function DichCabinPage() {
  const user = await currentUser();
  const cta = user ? APP : `/login?callbackUrl=${encodeURIComponent(APP)}`;
  const settings = cabinSettings();
  const vnd = Number(getSetting('vnd_per_credit'));
  const p = await cabinPrices(settings);
  const on = settings.cabin_enabled === '1';
  const FAQ = faq(Number(settings.cabin_max_minutes) || 60);
  const apk = dichCabinApk();
  const site = siteUrl();
  const ld = JSON.stringify([
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: BRAND, item: site },
        { '@type': 'ListItem', position: 2, name: 'Dịch Cabin', item: `${site}/dich-cabin` },
      ],
    },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ]).replace(/</g, '\\u003c');

  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
      <section className="relative overflow-hidden border-b border-line bg-white">
        <div className="wrap relative grid items-center gap-8 py-10 sm:py-16 md:grid-cols-2 md:gap-12">
          <div className="min-w-0">
            <nav aria-label="Đường dẫn" className="text-xs text-muted">
              <Link href="/" className="-my-2 inline-block py-2 hover:underline">{BRAND}</Link> <span aria-hidden>/</span> Dịch Cabin
            </nav>
            <h1 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Phiên dịch trực tiếp <span className="text-shine whitespace-nowrap">bằng AI</span>
            </h1>
            <p className="mt-5 text-base text-muted sm:text-lg">
              Người khác nói tiếng nước ngoài, bạn đọc và nghe bản dịch gần như ngay lập tức. Chạy trên trình duyệt, không cần cài app.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Mở Dịch Cabin</Link>
              <Link href="#gia" className="btn-ghost px-6 py-3 text-base">Xem giá</Link>
            </div>
          </div>
          <div className="relative grid place-items-center">
            <Illustration name="cabin" motion="bob" priority sizes="(min-width: 768px) 560px, 92vw"
              alt="Linh vật Dịch AI đeo tai nghe phiên dịch cuộc họp" className="relative h-auto w-full max-w-xl" />
          </div>
        </div>
      </section>

      <section className="wrap py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Ba bước<span className="h-bar" /></h2>
        <ol className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map(([t, d], k) => (
            <li key={t} className="card p-6">
              <p className="text-sm font-semibold text-accent-deep">Bước {k + 1}</p>
              <h3 className="mt-1 text-lg font-bold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-line bg-white">
        <div className="wrap py-14 sm:py-20">
          <h2 className="text-center text-3xl font-bold">Làm được gì trên web<span className="h-bar" /></h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {FEATURES.map(([t, d]) => (
              <div key={t} className="rounded-xl border border-line bg-paper/60 p-5">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-1 text-sm text-muted">{d}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-muted">
            {CABIN_LANGUAGES.length} ngôn ngữ đích: {CABIN_LANGUAGES.map(([, n]) => n.replace(/^Tiếng /, '')).join(', ')}.
          </p>
        </div>
      </section>

      <section id="gia" className="wrap scroll-mt-20 py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Giá cho {MINUTES} phút<span className="h-bar" /></h2>
        {p ? (
          <div className="mx-auto mt-10 grid max-w-3xl gap-4 sm:grid-cols-2">
            {[['Micro, có giọng đọc', p.mic], ['Âm thanh tab', p.tab]].map(([t, v]) => (
              <div key={t} className="card p-5">
                <p className="text-sm text-muted">{t}</p>
                <p className="mt-1 text-2xl font-bold text-accent-dark">{price(v * MINUTES)}</p>
                <p className="text-xs text-muted">{vndOf(v * MINUTES, vnd)}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-8 text-center text-muted">
            {on ? 'Đơn giá mỗi phút hiện ngay trước khi bạn bấm Bắt đầu.' : 'Dịch Cabin đang tạm dừng. Vui lòng quay lại sau.'}
          </p>
        )}
        <p className="mx-auto mt-6 max-w-2xl text-center text-sm text-muted">
          1 credit = 1 USD chi phí AI, dùng chung với Dịch tài liệu và Lồng tiếng video. Phần chưa dùng của phút cuối được hoàn lại.{' '}
          <Link href="/#bang-gia" className="font-medium text-accent-dark underline">So sánh giá ba công cụ</Link>.
        </p>
      </section>

      <section className="border-t border-line bg-white">
        <div className="wrap py-14 sm:py-20">
          <h2 id="hoi-dap" className="scroll-mt-20 text-center text-3xl font-bold">Câu hỏi thường gặp<span className="h-bar" /></h2>
          <div className="mx-auto mt-10 max-w-3xl space-y-3">
            {FAQ.map(([q, a]) => (
              <details key={q} className="card group p-5">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
                  {q}<span className="text-accent transition group-open:rotate-45" aria-hidden>+</span>
                </summary>
                <p className="mt-3 text-sm text-muted">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <div id="app-android" className="scroll-mt-20">
        <DichCabinAppPromoBanner showLearnMore={false} apk={apk} apkUrl={DICH_CABIN_APK_URL} />
      </div>
      <section className="wrap py-14">
        <h2 className="text-center text-2xl font-bold">App Android làm thêm được gì</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DICH_CABIN_FEATURES.map(([t, d]) => (
            <div key={t} className="card p-5">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-8 text-center text-sm text-muted">
          Với app, camera đọc và dịch chữ ngay trên điện thoại; giọng nói được gửi tới dịch vụ AI để dịch, bản chép lời và biên bản chỉ lưu trên máy bạn.{' '}
          <Link href="/dich-cabin/chinh-sach-quyen-rieng-tu" className="text-accent-dark underline">Chính sách quyền riêng tư của app</Link>
          {' · '}Liên hệ: <a href="mailto:led14900@gmail.com" className="text-accent-dark underline">led14900@gmail.com</a>
        </p>
      </section>
    </main>
  );
}

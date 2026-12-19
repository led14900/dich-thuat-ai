import Link from 'next/link';
import { currentUser } from '@/components/currentUser.server';
import { getSetting } from '@/server/db';
import { LANGUAGES } from '@/server/ingest';
import { separationAvailable, vieneuAvailable, cloneAvailable, estimateVideoMicro } from '@/server/video';
import { price, BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';
import Illustration from '@/components/Illustration';

// Trang giới thiệu công khai của Lồng tiếng video (cho người chưa đăng nhập và máy tìm kiếm).
// Câu chữ theo tính năng máy chủ đang bật: không hứa giọng hay tách nhạc khi admin đã tắt.
const TITLE = 'Lồng tiếng video YouTube bằng AI, có phụ đề';
const DESCRIPTION = 'Dán link YouTube hoặc tải video lên: chép lời, dịch phụ đề và lồng tiếng sang tiếng Việt và 17 ngôn ngữ khác. Xem ngay khi phần đầu xong.';
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/long-tieng-video' },
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/long-tieng-video', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

export const dynamic = 'force-dynamic';

const APP = '/app/video';
const vndOf = (micro, vnd) => (vnd > 0 && micro > 0 ? ` (≈ ${Math.max(1, Math.round(micro / 1e6 * vnd)).toLocaleString('vi-VN')}đ)` : '');

/** Giá ước tính 10 phút video; null khi tính năng đang tạm dừng (chưa có model/giá). */
function prices(vieneu) {
  try {
    const d = 600;
    return {
      subs: estimateVideoMicro({ durationSec: d, voice: 'browser' }),
      captions: estimateVideoMicro({ durationSec: d, voice: 'browser', useCaptions: true }),
      ai: estimateVideoMicro({ durationSec: d, voice: 'ai' }),
      vieneu: vieneu ? estimateVideoMicro({ durationSec: d, voice: 'vieneu' }) : 0,
    };
  } catch { return null; }
}

const STEPS = [
  ['link', 'Dán link hoặc tải video lên', 'Link YouTube, hoặc file video, âm thanh trên máy của bạn. Bạn thấy giá ước tính trước khi bấm Bắt đầu.'],
  ['voice', 'Chọn ngôn ngữ và giọng', 'Chỉ phụ đề, giọng trình duyệt miễn phí, hoặc giọng AI ghép thẳng vào video.'],
  ['subtitle', 'Xem và tải về', 'Xem ngay khi phần đầu xong. Tải phụ đề .srt, .vtt, bản chép lời Word, video đã ghép tiếng.'],
];

function voices({ vieneu, clone }) {
  return [
    ['Chỉ phụ đề', 'Dịch phụ đề, giữ nguyên tiếng gốc. Rẻ nhất.'],
    ['Giọng trình duyệt', 'Miễn phí, đọc ngay trên máy bạn khi xem trên trang.'],
    ['Giọng AI', 'Giọng tự nhiên, ghép vào file .m4a và .mp4 để tải về.'],
    ...(vieneu ? [['Giọng Việt - VieNeu', 'Đọc tiếng Việt tự nhiên. Bạn duyệt cách đọc từ tiếng Anh, tên riêng trước khi lồng tiếng.']] : []),
    ...(clone ? [['Giọng của bạn', 'Ghi âm 8 giây và xác nhận, video được đọc bằng chính giọng bạn.']] : []),
  ];
}

function faq({ maxMin, partMin, ttl, separation }) {
  return [
    ['Có thuyết minh video YouTube sang tiếng Việt được không?', 'Có. Dán link YouTube, chọn dịch sang Tiếng Việt và một kiểu giọng. Video có phụ đề tiếng Việt và giọng lồng tiếng đọc theo đúng thời điểm lời nói.'],
    ['Video dài bao lâu thì làm được?', `Tối đa ${maxMin} phút mỗi video. Video được chia thành từng phần khoảng ${partMin} phút; phần đầu xong là bạn xem được ngay, không phải chờ cả video.`],
    ['Lồng tiếng nghe có giống phim không?', `Giọng AI đọc theo thời gian từng câu, tự hạ tiếng gốc khi đang đọc.${separation ? ' Chọn "Tách nhạc nền" để bỏ giọng nói gốc, giữ nhạc và tiếng động như phim lồng tiếng.' : ''} Bạn chỉnh riêng âm lượng tiếng gốc và lời lồng tiếng khi xem.`],
    ['Video Netflix, phim có bản quyền thì sao?', 'Không hỗ trợ Netflix và dịch vụ có DRM. Với các phim này, hãy dùng Dịch Cabin để dịch trực tiếp âm thanh tab đang phát.'],
    ['Tính tiền thế nào?', 'Bạn thấy giá ước tính theo độ dài trước khi làm. Credit trừ theo từng phần đã xong; dừng giữa chừng thì không trừ phần chưa làm. Video YouTube có phụ đề sẵn thì rẻ hơn vì không phải chép lời.'],
    ['Video có bị lưu trên máy chủ không?', `Chỉ trong lúc xử lý. Kết quả từng phần được xoá khỏi máy chủ ngay khi trình duyệt của bạn đã lưu, hoặc sau ${ttl} giờ nếu không ai lấy. Bản đã lưu nằm trong trình duyệt của bạn.`],
  ];
}

export default async function LongTiengVideoPage() {
  const user = await currentUser();
  const cta = user ? APP : `/login?callbackUrl=${encodeURIComponent(APP)}`;
  const vieneu = vieneuAvailable();
  const clone = vieneu && cloneAvailable();
  const separation = separationAvailable();
  const vnd = Number(getSetting('vnd_per_credit'));
  const maxMin = Number(getSetting('video_max_minutes')) || 120;
  const partMin = Math.max(1, Math.round((Number(getSetting('video_part_seconds')) || 300) / 60));
  const ttl = Math.max(1, Number(getSetting('video_result_ttl_hours')) || 2);
  const p = prices(vieneu);
  const FAQ = faq({ maxMin, partMin, ttl, separation });
  const FEATURES = [
    ['Video dài làm từng phần', `Mỗi phần khoảng ${partMin} phút, xem ngay khi phần đầu xong. Tối đa ${maxMin} phút.`],
    [`${LANGUAGES.length} ngôn ngữ`, 'Tự nhận diện ngôn ngữ gốc; dịch sang tiếng Việt, Anh, Trung, Nhật, Hàn và nhiều thứ tiếng khác.'],
    separation
      ? ['Tách nhạc nền', 'Bỏ giọng nói gốc, giữ nhạc và tiếng động. Chỉnh riêng âm lượng nhạc và lời lồng tiếng.']
      : ['Chỉnh âm lượng riêng', 'Chỉnh to nhỏ tiếng gốc và lời lồng tiếng ngay khi xem.'],
    ['Tải về đủ định dạng', 'Phụ đề .srt, .vtt; bản chép lời song ngữ Word; âm thanh .m4a và video .mp4 đã ghép tiếng.'],
  ];
  const site = siteUrl();
  const ld = JSON.stringify([
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: BRAND, item: site },
        { '@type': 'ListItem', position: 2, name: 'Lồng tiếng video', item: `${site}/long-tieng-video` },
      ],
    },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ]).replace(/</g, '\\u003c');

  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
      <section className="relative overflow-hidden border-b border-line bg-white">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="wrap relative grid items-center gap-8 py-10 sm:py-16 md:grid-cols-2 md:gap-12">
          <div className="min-w-0">
            <nav aria-label="Đường dẫn" className="text-xs text-muted">
              <Link href="/" className="-my-2 inline-block py-2 hover:underline">{BRAND}</Link> <span aria-hidden>/</span> Lồng tiếng video
            </nav>
            <h1 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Lồng tiếng video <span className="text-shine whitespace-nowrap">bằng AI</span>
            </h1>
            <p className="mt-5 text-base text-muted sm:text-lg">
              Dán link YouTube hoặc tải video lên. {BRAND} chép lời, dịch phụ đề và lồng tiếng (thuyết minh) sang tiếng Việt
              hay {LANGUAGES.length - 1} ngôn ngữ khác. Video dài xem được ngay khi phần đầu xong.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Thử lồng tiếng video</Link>
              <Link href="#gia" className="btn-ghost px-6 py-3 text-base">Xem giá</Link>
            </div>
          </div>
          <div className="relative grid place-items-center">
            <div className="pointer-events-none absolute inset-6 rounded-[2rem] bg-gradient-to-br from-accent/15 via-transparent to-ink/10 blur-2xl" aria-hidden />
            <Illustration name="video" motion="bob" priority sizes="(min-width: 768px) 560px, 92vw"
              alt="Linh vật Dịch AI cầm micro lồng tiếng cho video có phụ đề" className="relative h-auto w-full max-w-xl" />
          </div>
        </div>
      </section>

      <section className="wrap py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Ba bước<span className="h-bar" /></h2>
        <ol className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map(([img, t, d], k) => (
            <li key={img} className="card flex flex-col p-5">
              <div className="aspect-[3/2] overflow-hidden rounded-xl bg-gradient-to-br from-paper to-accent/10 p-3">
                <Illustration name={img} motion="bob" delay={k * -1.6} sizes="(min-width: 768px) 360px, 90vw" className="h-full w-full object-contain" />
              </div>
              <p className="mt-4 text-sm font-semibold text-accent-deep">Bước {k + 1}</p>
              <h3 className="mt-1 text-lg font-bold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-line bg-white">
        <div className="wrap py-14 sm:py-20">
          <h2 className="text-center text-3xl font-bold">Chọn giọng lồng tiếng<span className="h-bar" /></h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {voices({ vieneu, clone }).map(([t, d]) => (
              <div key={t} className="rounded-xl border border-line bg-paper/60 p-5">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-1 text-sm text-muted">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="wrap py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Làm được gì<span className="h-bar" /></h2>
        <div className="mt-10 grid gap-6 sm:grid-cols-2">
          {FEATURES.map(([t, d]) => (
            <div key={t} className="card p-6">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-center text-sm text-muted">
          Không hỗ trợ Netflix và dịch vụ có DRM. Với các phim này, hãy dùng{' '}
          <Link href="/dich-cabin" className="font-medium text-accent-dark underline">Dịch Cabin</Link> để dịch âm thanh tab đang phát.
        </p>
      </section>

      <section id="gia" className="scroll-mt-20 border-y border-line bg-white">
        <div className="wrap py-14 sm:py-20">
          <h2 className="text-center text-3xl font-bold">Giá cho 10 phút video<span className="h-bar" /></h2>
          {p ? (
            <>
              <div className="mx-auto mt-10 grid max-w-3xl gap-4 sm:grid-cols-2">
                <div className="card p-5"><p className="text-sm text-muted">Phụ đề + giọng trình duyệt</p><p className="mt-1 text-2xl font-bold text-accent-dark">~{price(p.subs)}</p><p className="text-xs text-muted">{vndOf(p.subs, vnd).trim()}</p></div>
                <div className="card p-5"><p className="text-sm text-muted">Giọng AI</p><p className="mt-1 text-2xl font-bold text-accent-dark">~{price(p.ai)}</p><p className="text-xs text-muted">{vndOf(p.ai, vnd).trim()}</p></div>
                {p.vieneu > 0 && <div className="card p-5"><p className="text-sm text-muted">Giọng Việt - VieNeu</p><p className="mt-1 text-2xl font-bold text-accent-dark">~{price(p.vieneu)}</p><p className="text-xs text-muted">{vndOf(p.vieneu, vnd).trim()}</p></div>}
                <div className="card p-5"><p className="text-sm text-muted">YouTube có phụ đề sẵn</p><p className="mt-1 text-2xl font-bold text-accent-dark">~{price(p.captions)}</p><p className="text-xs text-muted">Không phải chép lời{vndOf(p.captions, vnd)}</p></div>
              </div>
              <p className="mx-auto mt-6 max-w-2xl text-center text-sm text-muted">
                1 credit = 1 USD chi phí AI, dùng chung với Dịch tài liệu và Dịch Cabin. Giá ước tính hiện trước khi bạn bấm Bắt đầu;
                credit trừ theo từng phần đã xong. <Link href="/#bang-gia" className="font-medium text-accent-dark underline">So sánh giá ba công cụ</Link>.
              </p>
            </>
          ) : <p className="mt-8 text-center text-muted">Lồng tiếng video đang tạm dừng. Vui lòng quay lại sau.</p>}
        </div>
      </section>

      <section className="wrap py-14 sm:py-20">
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
      </section>

      <section className="border-t border-line bg-ink text-white">
        <div className="wrap flex flex-col items-center gap-6 py-12 text-center sm:flex-row sm:text-left">
          <Illustration name="mascot" motion="wave" sizes="96px" className="h-auto w-20 shrink-0" />
          <div className="flex-1">
            <h2 className="text-2xl font-bold">Thử với video đầu tiên của bạn</h2>
            <p className="mt-1 text-white/70">Đăng nhập bằng Gmail, dán link YouTube và xem giá trước khi làm.</p>
          </div>
          <Link href={cta} className="btn-accent shrink-0 px-6 py-3 text-base">Lồng tiếng video</Link>
        </div>
      </section>
    </main>
  );
}

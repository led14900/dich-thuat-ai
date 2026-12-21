import Link from 'next/link';
import { currentUser } from '@/components/currentUser.server';
import { getSetting } from '@/server/db';
import { LANGUAGES } from '@/server/ingest';
import { listModels, estimateMicro } from '@/server/billing';
import { templateOptions } from '@/server/templates';
import { price, usd, BRAND, MODE_LABEL } from '@/components/format';
import { siteUrl } from '@/components/site';
import Illustration from '@/components/Illustration';

// Trang giới thiệu công khai của Dịch tài liệu (cho người chưa đăng nhập và máy tìm kiếm).
const TITLE = 'Dịch tài liệu PDF, Word, ảnh scan bằng AI, giữ định dạng';
const DESCRIPTION = 'Dịch PDF (cả bản scan), Word, ảnh sang tiếng Việt và 17 ngôn ngữ khác. Giữ bảng, tiêu đề, công thức toán; xuất Word song ngữ 2 cột. Trả theo trang.';
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/dich-tai-lieu' },
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/dich-tai-lieu', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

export const dynamic = 'force-dynamic';

const APP = '/app';
const vndOf = (micro, vnd) => (vnd > 0 && micro > 0 ? `≈ ${Math.max(1, Math.round(micro / 1e6 * vnd)).toLocaleString('vi-VN')}đ` : '');

const STEPS = [
  ['upload', 'Tải file lên', 'PDF, Word .docx, ảnh chụp hoặc văn bản dán vào. Chọn ngôn ngữ đích, chuyên ngành và kiểu bản dịch.'],
  ['scan', 'AI đọc và dịch từng trang', 'Bản scan, ảnh chụp được đọc như người: bảng, tiêu đề, công thức giữ đúng chỗ. Xem trước từng trang ngay khi xong.'],
  ['bilingual', 'Tải file Word', 'Song ngữ 2 cột, song ngữ xen kẽ hoặc chỉ bản dịch. Có thêm bản Markdown.'],
];

const FEATURES = [
  ['Đọc được bản scan', 'PDF scan, ảnh chụp bằng điện thoại: AI đọc từng trang như ảnh, không cần phần mềm OCR riêng.'],
  ['Giữ nguyên định dạng', 'Tiêu đề, bảng, danh sách, chữ đậm nghiêng giữ nguyên. Mỗi trang gốc thành một trang Word để dễ đối chiếu.'],
  ['Công thức toán thật', 'Công thức đọc thành LaTeX, chỉ dịch phần chữ. Trong Word là phương trình thật như Insert → Equation.'],
  ['Song ngữ 2 cột', 'Bản gốc và bản dịch đặt cạnh nhau từng đoạn, tiện học, rà soát hợp đồng, tài liệu kỹ thuật.'],
  ['Hết credit vẫn giữ phần đã dịch', 'Dịch tiếp sau khi nạp, không tính lại trang đã xong.'],
  ['Riêng tư', 'File gốc xoá khỏi máy chủ ngay khi dịch xong. Bản dịch lưu trên trình duyệt của bạn.'],
];

function faq(ttl, maxMb) {
  return [
    ['Dịch tài liệu nhận file gì?', `PDF (cả bản scan), Word .docx, ảnh JPG/PNG/WEBP, TXT, Markdown, hoặc văn bản dán vào. File tối đa ${maxMb} MB, riêng ảnh tối đa 4 MB. Bạn nhận về file Word và Markdown.`],
    ['Dịch PDF scan có giữ định dạng không?', 'Có. AI đọc từng trang như ảnh nên giữ được tiêu đề, bảng, danh sách. Mỗi trang gốc thành một trang Word, chân trang ghi số trang gốc để đối chiếu.'],
    ['Tài liệu có công thức toán thì sao?', 'Công thức được đọc thành LaTeX, chỉ phần chữ được dịch. Trong file Word, công thức là phương trình thật; file Markdown giữ nguyên LaTeX.'],
    ['Dịch song ngữ 2 cột là gì?', 'Bản gốc bên trái, bản dịch bên phải, khớp từng đoạn. Bạn cũng có thể chọn song ngữ xen kẽ (đoạn gốc rồi đoạn dịch) hoặc chỉ bản dịch.'],
    ['Tính tiền thế nào?', 'Trừ credit theo token thật của từng trang đã dịch, tuỳ model bạn chọn. Bạn thấy giá ước tính trước khi bắt đầu. Hết credit giữa chừng thì dừng, phần đã dịch vẫn tải được.'],
    ['Tài liệu có bị lưu trên máy chủ không?', `File gốc bị xoá ngay khi dịch xong. Bản dịch tải về lưu trong trình duyệt của bạn, rồi máy chủ xoá. Nếu bạn đóng trang trước khi xong, máy chủ giữ bản dịch tối đa ${ttl} giờ để chờ bạn mở lại.`],
  ];
}

export default async function DichTaiLieuPage() {
  const user = await currentUser();
  const cta = user ? APP : `/login?callbackUrl=${encodeURIComponent(APP)}`;
  const vnd = Number(getSetting('vnd_per_credit'));
  const ttl = Math.max(1, Number(getSetting('result_ttl_hours')) || 24);
  const maxMb = Number(getSetting('max_upload_mb')) || 50;
  // PDF và ảnh cần model đọc ảnh: chỉ liệt kê các model đó, rẻ trước.
  const models = listModels({ enabledOnly: true }).filter(m => m.vision)
    .map(m => ({ ...m, page: estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }) }))
    .sort((a, b) => a.page - b.page);
  let specialties = [];
  try { specialties = templateOptions().filter(t => t.id !== 'default').map(t => t.name).filter(Boolean); } catch { /* thiếu file mẫu: bỏ mục chuyên ngành */ }
  const FAQ = faq(ttl, maxMb);
  const site = siteUrl();
  const ld = JSON.stringify([
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: BRAND, item: site },
        { '@type': 'ListItem', position: 2, name: 'Dịch tài liệu', item: `${site}/dich-tai-lieu` },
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
              <Link href="/" className="-my-2 inline-block py-2 hover:underline">{BRAND}</Link> <span aria-hidden>/</span> Dịch tài liệu
            </nav>
            <h1 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Dịch tài liệu <span className="text-shine whitespace-nowrap">bằng AI</span>, giữ nguyên định dạng
            </h1>
            <p className="mt-5 text-base text-muted sm:text-lg">
              Dịch PDF (cả bản scan), Word, ảnh sang tiếng Việt hay {LANGUAGES.length - 1} ngôn ngữ khác. Bảng, tiêu đề, công thức toán
              giữ đúng chỗ; nhận file Word song ngữ 2 cột. Trả theo trang, không thuê bao.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Dịch tài liệu ngay</Link>
              <Link href="#gia" className="btn-ghost px-6 py-3 text-base">Xem giá</Link>
            </div>
          </div>
          <div className="relative grid place-items-center">
            <div className="pointer-events-none absolute inset-6 rounded-[2rem] bg-gradient-to-br from-accent/15 via-transparent to-ink/10 blur-2xl" aria-hidden />
            <Illustration name="doc" motion="bob" priority sizes="(min-width: 768px) 560px, 92vw"
              alt="Linh vật Dịch AI chuyển trang tài liệu thành bản dịch hai cột" className="relative h-auto w-full max-w-xl" />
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
          <h2 className="text-center text-3xl font-bold">Làm được gì<span className="h-bar" /></h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(([t, d]) => (
              <div key={t} className="rounded-xl border border-line bg-paper/60 p-5">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-1 text-sm text-muted">{d}</p>
              </div>
            ))}
          </div>
          <div className="mt-10 grid gap-6 md:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-accent-deep">Kiểu bản dịch</h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {Object.values(MODE_LABEL).map(l => <li key={l} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm">{l}</li>)}
              </ul>
            </div>
            {specialties.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold uppercase tracking-wide text-accent-deep">{specialties.length} chuyên ngành</h3>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {specialties.map(s => <li key={s} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm">{s}</li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
      </section>

      <section id="gia" className="wrap scroll-mt-20 py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Giá mỗi trang<span className="h-bar" /></h2>
        <p className="mx-auto mt-4 max-w-2xl text-center text-sm text-muted">
          Ước tính cho một trang A4 nhiều chữ, dịch song ngữ. Credit trừ theo token thật của từng trang; 1 credit = 1 USD chi phí AI.
        </p>
        {models.length ? (
          <div className="mx-auto mt-8 grid max-w-4xl gap-3 sm:grid-cols-2">
            {models.map((m, k) => (
              <div key={m.id} className="card flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{m.label}{k === 0 && <span className="badge bg-accent/15 text-accent-deep">Rẻ nhất</span>}</p>
                  {m.description && <p className="text-xs text-muted">{m.description}</p>}
                  <p className="text-xs text-muted">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-semibold text-accent-dark">~{price(m.page)}</p>
                  {vndOf(m.page, vnd) && <p className="text-xs text-muted">{vndOf(m.page, vnd)}</p>}
                </div>
              </div>
            ))}
          </div>
        ) : <p className="mt-8 text-center text-muted">Đang cập nhật bảng giá.</p>}
        <p className="mt-6 text-center text-sm text-muted">
          Credit trừ đúng chi phí token: (token vào × giá vào + token ra × giá ra) / 1.000.000.{' '}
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

      <section className="border-t border-line bg-ink text-white">
        <div className="wrap flex flex-col items-center gap-6 py-12 text-center sm:flex-row sm:text-left">
          <Illustration name="mascot" motion="wave" sizes="96px" className="h-auto w-20 shrink-0" />
          <div className="flex-1">
            <h2 className="text-2xl font-bold">Thử với tài liệu đầu tiên của bạn</h2>
            <p className="mt-1 text-white/70">Đăng nhập bằng Gmail, tải file lên và xem giá trước khi dịch.</p>
          </div>
          <Link href={cta} className="btn-accent shrink-0 px-6 py-3 text-base">Dịch tài liệu</Link>
        </div>
      </section>
    </main>
  );
}

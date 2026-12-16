import Link from 'next/link';
import { listModels, estimateMicro, cheapestModelPromo } from '@/server/billing';
import { getSetting } from '@/server/db';
import { currentUser } from '@/server/session';
import { credit, usd } from '@/components/format';
import PromoBanner from '@/components/PromoBanner';

export const dynamic = 'force-dynamic';

const FEATURES = [
  ['Giữ định dạng', 'Tiêu đề, bảng, danh sách giữ nguyên trong file Word. Chọn song ngữ 2 cột, xen kẽ, hoặc chỉ bản dịch.'],
  ['Dịch cả công thức toán', 'Công thức trong PDF, ảnh được đọc thành LaTeX và giữ nguyên khi dịch. File Word ra phương trình thật, bấm vào sửa được.'],
  ['18 chuyên ngành', 'Y khoa, pháp lý, tài chính, kỹ thuật, logistics, xây dựng... dùng đúng thuật ngữ.'],
  ['Dịch được bản scan', 'PDF scan, ảnh chụp bằng điện thoại vẫn dịch được.'],
  ['Trả theo token', 'Không thuê bao. Hết credit giữa chừng vẫn tải được phần đã dịch.'],
  ['Máy chủ không giữ tài liệu', 'File gốc xoá ngay khi dịch xong. Bản dịch lưu trên trình duyệt của bạn.'],
];

/** Câu hỏi thường gặp: giá nạp, khuyến mại và thời hạn lưu lấy từ cài đặt hiện hành để không hứa sai. */
function buildFaq({ vnd, market, ttl }) {
  const promo = vnd > 0 && market > vnd ? ` Đang khuyến mại: 100 credit chỉ ${(100 * vnd).toLocaleString('vi-VN')}đ.` : '';
  return [
    ['Dịch được file gì?', 'PDF (cả bản scan), Word .docx, ảnh JPG/PNG/WEBP, TXT, hoặc văn bản dán vào. Bạn nhận về file Word và Markdown.'],
    ['Có giữ định dạng không?', 'Có. Tiêu đề, bảng, danh sách, chữ đậm nghiêng giữ nguyên. Với PDF và ảnh, mỗi trang gốc thành một trang Word, chân trang ghi số trang gốc để đối chiếu.'],
    ['Tài liệu có công thức toán thì sao?', 'Công thức được đọc thành LaTeX ($…$, $$…$$), chỉ phần chữ được dịch. Trong file Word, công thức là phương trình thật như khi gõ bằng Insert → Equation. File Markdown giữ nguyên LaTeX, mở bằng Obsidian, Typora, VS Code hay GitHub sẽ thấy công thức.'],
    ['Credit tính thế nào?', '1 credit = 1 USD chi phí AI. Mỗi trang trừ theo token thật: (token vào × giá vào + token ra × giá ra) / 1.000.000, với giá tính theo 1 triệu token như bảng giá. Không thuê bao.'],
    ['Hết credit giữa chừng thì sao?', 'Việc dịch tạm dừng, phần đã xong vẫn tải được. Nạp thêm rồi bấm "Dịch tiếp", trang đã dịch không bị tính lại.'],
    ['Nạp credit thế nào?', `Quét mã VietQR ở trang Credit. Tiền về khoảng 1 phút là credit được cộng.${promo}`],
    ['Tài liệu có bị lưu trên máy chủ không?', `Không lâu. File gốc bị xoá ngay khi dịch xong. Bản dịch được tải về lưu trong trình duyệt của bạn (IndexedDB), sau đó máy chủ xoá luôn. Nếu bạn đóng trang trước khi dịch xong, máy chủ giữ bản dịch tối đa ${ttl} giờ để chờ bạn mở lại. Muốn xem lại, hãy mở bằng đúng trình duyệt đó; bản đã lưu trong trình duyệt bạn tự xoá được bất cứ lúc nào.`],
  ];
}

const steps = (bonus) => [
  ['1', 'Đăng nhập Gmail', bonus > 0 ? 'Có sẵn credit để dịch thử.' : 'Không cần mật khẩu riêng.'],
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
  const FAQ = buildFaq({ vnd, market, ttl });
  const STEPS = steps(bonus);

  return (
    <main>
      <section className="border-b border-line bg-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:py-16 md:grid-cols-2 md:gap-12 md:py-20">
          <div>
            <span className="badge bg-accent/10 text-accent-dark">PDF · Word · Ảnh · Văn bản</span>
            <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl md:text-5xl">
              Dịch tài liệu bằng AI,<br /><span className="text-accent">giữ nguyên định dạng.</span>
            </h1>
            <p className="mt-5 text-base text-muted sm:text-lg">
              Tải PDF hay Word lên rồi nhận về file Word đã dịch, bảng và tiêu đề vẫn nằm đúng chỗ như bản gốc.
            </p>
            <PromoBanner {...promo} className="mt-6 max-w-md" />
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Dịch tài liệu ngay</Link>
              <Link href="#bang-gia" className="btn-ghost px-6 py-3 text-base">Xem bảng giá</Link>
            </div>
            {bonus > 0 && !user && (
              <p className="mt-4 text-sm text-muted">Đăng nhập Gmail, nhận <b>{credit(bonus, 2)} credit</b> dịch thử.</p>
            )}
          </div>
          <div className="card overflow-hidden shadow-sm">
            <div className="flex items-center gap-1.5 border-b border-line bg-paper px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-line" /><span className="h-2.5 w-2.5 rounded-full bg-line" /><span className="h-2.5 w-2.5 rounded-full bg-line" />
              <span className="ml-2 text-xs text-muted">huong-dan-su-dung.pdf → Tiếng Việt · Song ngữ 2 cột</span>
            </div>
            <div className="grid grid-cols-2 divide-x divide-line text-sm">
              <div className="space-y-2 p-5">
                <p className="font-semibold">3. Getting started</p>
                <p className="text-muted">Charge the device for 2 hours before first use. The light turns green when fully charged.</p>
                <table className="w-full border border-line text-xs"><tbody><tr className="bg-paper"><td className="border border-line p-1">Mode</td><td className="border border-line p-1">Battery</td></tr><tr><td className="border border-line p-1">Eco</td><td className="border border-line p-1">8 hours</td></tr></tbody></table>
              </div>
              <div className="space-y-2 bg-accent/5 p-5">
                <p className="font-semibold">3. Bắt đầu sử dụng</p>
                <p className="text-muted">Sạc thiết bị 2 giờ trước lần dùng đầu tiên. Đèn chuyển sang màu xanh khi sạc đầy.</p>
                <table className="w-full border border-line text-xs"><tbody><tr className="bg-paper"><td className="border border-line p-1">Chế độ</td><td className="border border-line p-1">Pin</td></tr><tr><td className="border border-line p-1">Tiết kiệm</td><td className="border border-line p-1">8 giờ</td></tr></tbody></table>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-muted">
              <span>Trang 3/12 · 4.812 token</span><span className="font-semibold text-accent-dark">−0,0031 credit</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20">
        <h2 className="text-center text-3xl font-bold">3 bước là xong</h2>
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map(([n, t, d]) => (
            <div key={n} className="card p-6">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-ink font-bold text-white">{n}</span>
              <h3 className="mt-4 font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <h2 className="text-center text-3xl font-bold">Làm được gì</h2>
          <div className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-3">
            {FEATURES.map(([t, d]) => (
              <div key={t}>
                <h3 className="flex items-center gap-2 font-semibold"><span className="h-2 w-2 rounded-full bg-accent" />{t}</h3>
                <p className="mt-1.5 text-sm text-muted">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="bang-gia" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20">
        <h2 className="text-center text-3xl font-bold">Bảng giá theo model</h2>
        <p className="mx-auto mt-3 max-w-2xl text-center text-muted">
          Credit trừ đúng chi phí token: <i>(token vào × giá vào + token ra × giá ra) / 1.000.000</i>, giá tính theo 1 triệu token.
          Giá mỗi trang ước tính cho trang A4 nhiều chữ, dịch song ngữ.
        </p>
        <PromoBanner {...promo} className="mx-auto mt-6 max-w-xl" />
        <div className="card mt-10 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-3 sm:px-5">Model</th><th className="hidden px-5 py-3 sm:table-cell">Giá vào / 1M token</th><th className="hidden px-5 py-3 sm:table-cell">Giá ra / 1M token</th><th className="px-4 py-3 text-right sm:px-5 sm:text-left">≈ mỗi trang</th></tr>
            </thead>
            <tbody>
              {models.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-muted">Đang cập nhật bảng giá.</td></tr>}
              {models.map(m => { const page = estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }); return (
                <tr key={m.id} className="border-t border-line">
                  <td className="px-4 py-4 sm:px-5">
                    <div className="font-semibold">{m.label}</div><div className="text-xs text-muted">{m.description}</div>
                    <div className="text-xs text-muted sm:hidden">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</div>
                  </td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.input_price_per_m)}</td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.output_price_per_m)}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-right sm:px-5 sm:text-left">
                    <div className="font-semibold text-accent-dark">~{credit(page)} credit</div>
                    {vnd > 0 && <div className="text-xs text-muted">≈ {Math.max(1, Math.round(page / 1e6 * vnd)).toLocaleString('vi-VN')}đ</div>}
                  </td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        <div className="mt-10 text-center">
          <Link href={cta} className="btn-accent px-6 py-3 text-base">Bắt đầu dịch</Link>
        </div>
      </section>

      <section id="hoi-dap" className="scroll-mt-20 border-t border-line bg-white">
        <div className="mx-auto max-w-3xl px-4 py-20">
          <h2 className="text-center text-3xl font-bold">Câu hỏi thường gặp</h2>
          <div className="mt-10 divide-y divide-line">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                  {q}<span className="text-accent transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-muted">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(FAQ, bonus) }} />
    </main>
  );
}

/** Dữ liệu có cấu trúc cho Google: ứng dụng web + câu hỏi thường gặp. */
function jsonLd(FAQ, bonus) {
  const site = (process.env.NEXTAUTH_URL || 'https://dich.airender.vn').replace(/\/+$/, '');
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Dịch AI',
      url: site,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      inLanguage: 'vi',
      description: 'Dịch tài liệu PDF, Word, ảnh chụp bằng AI, giữ nguyên định dạng và công thức toán. Trả theo token thật.',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: bonus > 0 ? 'Trả theo lượng dùng, tặng credit dùng thử khi đăng ký' : 'Trả theo lượng dùng, không thuê bao' },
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

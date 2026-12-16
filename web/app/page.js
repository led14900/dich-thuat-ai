import Link from 'next/link';
import { listModels, estimateMicro } from '@/server/billing';
import { getSetting } from '@/server/db';
import { currentUser } from '@/server/session';
import { credit, usd } from '@/components/format';
import PromoBanner from '@/components/PromoBanner';

export const dynamic = 'force-dynamic';

const FEATURES = [
  ['Giữ nguyên định dạng', 'Tiêu đề, bảng biểu, danh sách, in đậm/nghiêng được dựng lại đúng cấu trúc trong file Word.'],
  ['3 kiểu bản dịch', 'Song ngữ xen kẽ, song ngữ 2 cột để đối chiếu, hoặc chỉ bản dịch sạch.'],
  ['17 chuyên ngành', 'Y khoa, pháp lý, tài chính, kỹ thuật, logistics, xây dựng… giữ đúng thuật ngữ.'],
  ['PDF scan vẫn dịch được', 'AI đọc từng trang như ảnh, nên PDF chụp, ảnh điện thoại đều dịch được.'],
  ['Trả đúng token thật', 'Không thuê bao, không làm tròn theo trang. Hết credit giữa chừng thì phần đã dịch vẫn tải được.'],
  ['Riêng tư', 'File chỉ bạn tải được. Không dùng để huấn luyện mô hình.'],
];

const FAQ = [
  ['Dịch được những loại tài liệu nào?', 'PDF (kể cả PDF scan, ảnh chụp trong PDF), file Word .docx, ảnh JPG/PNG/WEBP, file TXT và văn bản dán trực tiếp. Kết quả trả về dạng file Word (.docx) và Markdown.'],
  ['Bản dịch có giữ nguyên định dạng không?', 'Có. Tiêu đề, bảng biểu, danh sách, chữ in đậm/in nghiêng được dựng lại đúng cấu trúc trong file Word. Mỗi trang gốc là một trang Word riêng, chân trang ghi số trang gốc để đối chiếu.'],
  ['Credit tính như thế nào?', 'Credit trừ đúng bằng chi phí token thật của model bạn chọn: token vào × giá vào + token ra × giá ra. 1 credit = 1 USD. Không thuê bao, không làm tròn theo trang.'],
  ['Hết credit giữa chừng thì sao?', 'Việc dịch tạm dừng, phần đã dịch vẫn tải được. Nạp thêm credit rồi bấm "Dịch tiếp", các trang đã dịch không bị tính tiền lại.'],
  ['Nạp credit bằng cách nào?', 'Chuyển khoản ngân hàng bằng mã VietQR trong trang Credit, credit được cộng tự động sau khoảng 1 phút. Đang khuyến mại: nạp 100 credit chỉ 150.000đ.'],
  ['Tài liệu của tôi có an toàn không?', 'File và bản dịch chỉ chủ tài khoản tải được. Tài liệu không được dùng để huấn luyện mô hình AI.'],
];

const STEPS = [
  ['1', 'Đăng nhập Gmail', 'Một chạm, được tặng credit dùng thử.'],
  ['2', 'Tải tài liệu lên', 'PDF, Word, ảnh chụp hoặc dán văn bản. Chọn ngôn ngữ và model.'],
  ['3', 'Tải bản dịch', 'Nhận file Word (.docx) và Markdown. Credit trừ theo token đã dùng.'],
];

export default async function Home() {
  const user = await currentUser();
  const models = listModels({ enabledOnly: true });
  const bonus = Number(getSetting('signup_bonus_micro'));
  const vnd = Number(getSetting('vnd_per_credit'));
  const market = Number(getSetting('market_vnd_per_usd'));
  // Banner khuyến mại: số trang 100 credit dịch được với model mặc định (model đầu bảng).
  const promo = { vndPerCredit: vnd, marketVnd: market, modelLabel: models[0]?.label,
    pageMicro: models[0] ? estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: models[0] }) : 0 };
  const cta = user ? '/app' : '/login';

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
              Tải PDF hoặc Word lên, nhận lại file Word đã dịch với bảng biểu và tiêu đề như bản gốc.
              Trả theo token thật, không thuê bao.
            </p>
            <PromoBanner {...promo} className="mt-6 max-w-md" />
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={cta} className="btn-accent px-6 py-3 text-base">Dịch tài liệu ngay</Link>
              <Link href="#bang-gia" className="btn-ghost px-6 py-3 text-base">Xem bảng giá</Link>
            </div>
            {bonus > 0 && !user && (
              <p className="mt-4 text-sm text-muted">Đăng ký bằng Gmail, tặng ngay <b>{credit(bonus, 2)} credit</b> để dịch thử.</p>
            )}
          </div>
          <div className="card overflow-hidden shadow-sm">
            <div className="flex items-center gap-1.5 border-b border-line bg-paper px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-line" /><span className="h-2.5 w-2.5 rounded-full bg-line" /><span className="h-2.5 w-2.5 rounded-full bg-line" />
              <span className="ml-2 text-xs text-muted">hop-dong-mua-ban.pdf → Tiếng Việt · Song ngữ 2 cột</span>
            </div>
            <div className="grid grid-cols-2 divide-x divide-line text-sm">
              <div className="space-y-2 p-5">
                <p className="font-semibold">Article 3. Payment</p>
                <p className="text-muted">The Buyer shall pay 30% of the contract value within 7 days of signing.</p>
                <table className="w-full border border-line text-xs"><tbody><tr className="bg-paper"><td className="border border-line p-1">Item</td><td className="border border-line p-1">Qty</td></tr><tr><td className="border border-line p-1">Steel pipe</td><td className="border border-line p-1">1,200</td></tr></tbody></table>
              </div>
              <div className="space-y-2 bg-accent/5 p-5">
                <p className="font-semibold">Điều 3. Thanh toán</p>
                <p className="text-muted">Bên Mua thanh toán 30% giá trị hợp đồng trong vòng 7 ngày kể từ ngày ký.</p>
                <table className="w-full border border-line text-xs"><tbody><tr className="bg-paper"><td className="border border-line p-1">Hạng mục</td><td className="border border-line p-1">SL</td></tr><tr><td className="border border-line p-1">Ống thép</td><td className="border border-line p-1">1.200</td></tr></tbody></table>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-muted">
              <span>Trang 3/12 · 4.812 token</span><span className="font-semibold text-accent-dark">−0,0031 credit</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20">
        <h2 className="text-center text-3xl font-bold">3 bước, không cần cài đặt</h2>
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
          Credit trừ đúng bằng chi phí token thật của nhà cung cấp AI: <i>token vào × giá vào + token ra × giá ra</i>.
          Giá mỗi trang là ước tính cho một trang A4 chữ dày, dịch song ngữ.
        </p>
        <PromoBanner {...promo} className="mx-auto mt-6 max-w-xl" />
        <div className="card mt-10 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-3 sm:px-5">Model</th><th className="hidden px-5 py-3 sm:table-cell">Giá vào / 1M token</th><th className="hidden px-5 py-3 sm:table-cell">Giá ra / 1M token</th><th className="px-4 py-3 text-right sm:px-5 sm:text-left">≈ mỗi trang</th></tr>
            </thead>
            <tbody>
              {models.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-muted">Đang cập nhật bảng giá.</td></tr>}
              {models.map(m => (
                <tr key={m.id} className="border-t border-line">
                  <td className="px-4 py-4 sm:px-5">
                    <div className="font-semibold">{m.label}</div><div className="text-xs text-muted">{m.description}</div>
                    <div className="text-xs text-muted sm:hidden">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</div>
                  </td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.input_price_per_m)}</td>
                  <td className="hidden px-5 py-4 sm:table-cell">{usd(m.output_price_per_m)}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-right sm:px-5 sm:text-left">
                    <div className="font-semibold text-accent-dark">~{credit(estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }))} credit</div>
                    {vnd > 0 && <div className="text-xs text-muted">≈ {Math.max(1, Math.round(estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }) / 1e6 * vnd)).toLocaleString('vi-VN')}đ</div>}
                  </td>
                </tr>
              ))}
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

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd() }} />
    </main>
  );
}

/** Dữ liệu có cấu trúc cho Google: ứng dụng web + câu hỏi thường gặp. */
function jsonLd() {
  const site = process.env.NEXTAUTH_URL || 'https://dich.airender.vn';
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Dịch AI',
      url: site,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      inLanguage: 'vi',
      description: 'Dịch tài liệu PDF, Word, ảnh chụp bằng AI, giữ nguyên định dạng. Trả theo token thật.',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: 'Trả theo lượng dùng, tặng credit dùng thử khi đăng ký' },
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

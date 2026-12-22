import { notFound } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import LEGAL from '@/server/legal';

/** Khung chung của trang Điều khoản và Quyền riêng tư. Chưa công bố thì chỉ quản trị viên xem được bản nháp. */
export default async function LegalPage({ title, intro, sections }) {
  if (!LEGAL.published && !(await currentUser())?.isAdmin) notFound();
  return (
    <main className="wrap max-w-3xl py-10 leading-relaxed text-ink/85">
      {!LEGAL.published && (
        <p role="note" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <b>Bản nháp.</b> Chỉ quản trị viên thấy trang này. Cần xác nhận tên đơn vị vận hành, email hỗ trợ, chính sách hoàn tiền và ngày hiệu lực trước khi công bố.
        </p>
      )}
      <h1 className="text-2xl font-bold text-ink sm:text-3xl">{title}</h1>
      <p className="mt-1 text-sm text-muted">
        Hiệu lực từ {LEGAL.effectiveDate || '[chưa chọn ngày]'} · Đơn vị vận hành: {LEGAL.operator}
      </p>
      <p className="mt-6">{intro}</p>
      {sections.map(([t, body], k) => (
        <section key={t} className="mt-8">
          <h2 className="text-lg font-semibold text-ink">{k + 1}. {t}</h2>
          <ul className="mt-2 list-disc space-y-2 pl-5">
            {body.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </section>
      ))}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">{sections.length + 1}. Liên hệ</h2>
        <p className="mt-2">
          Email: <a className="font-medium text-accent-dark underline" href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
        </p>
      </section>
    </main>
  );
}

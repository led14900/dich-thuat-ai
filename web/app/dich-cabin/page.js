import Link from 'next/link';
import DichCabinAppPromoBanner from '@/components/dich-cabin/dich-cabin-app-promo-banner-full-width';
import { dichCabinApk, DICH_CABIN_APK_URL } from '@/server/apps';
import { DICH_CABIN_FEATURES } from '@/components/dich-cabin/dich-cabin-app-logo-features-and-store-link';

// Trang giới thiệu app Android "Dịch Cabin" (công khai).
export const metadata = {
  title: 'Dịch Cabin – Ứng dụng phiên dịch AI trực tiếp trên Android',
  description: 'Dịch giọng nói trực tiếp, hội thoại 2 chiều, chép lời và làm biên bản cuộc họp, camera dịch chữ Trung, Nhật, Hàn, Anh.',
  alternates: { canonical: '/dich-cabin' },
};

export const dynamic = 'force-dynamic';

export default function DichCabinPage() {
  const apk = dichCabinApk();
  return (
    <main>
      <DichCabinAppPromoBanner showLearnMore={false} apk={apk} apkUrl={DICH_CABIN_APK_URL} />

      <section className="wrap py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Làm được gì</h2>
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {DICH_CABIN_FEATURES.map(([t, d]) => (
            <div key={t} className="card p-6">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line bg-white">
        <div className="wrap py-12 text-sm text-muted">
          <p>
            Camera đọc chữ và dịch chữ chạy ngay trên điện thoại. Giọng nói được gửi tới dịch vụ AI để dịch; bản chép lời
            và biên bản chỉ lưu trên máy của bạn. Không quảng cáo, không theo dõi.
          </p>
          <p className="mt-3">
            <Link href="/dich-cabin/chinh-sach-quyen-rieng-tu" className="text-accent-dark underline">Chính sách quyền riêng tư</Link>
            {' · '}Liên hệ: <a href="mailto:led14900@gmail.com" className="text-accent-dark underline">led14900@gmail.com</a>
          </p>
        </div>
      </section>
    </main>
  );
}

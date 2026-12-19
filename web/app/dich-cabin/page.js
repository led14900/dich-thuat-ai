import Link from 'next/link';
import DichCabinAppPromoBanner from '@/components/dich-cabin/dich-cabin-app-promo-banner-full-width';
import { dichCabinApk, DICH_CABIN_APK_URL } from '@/server/apps';
import { DICH_CABIN_FEATURES } from '@/components/dich-cabin/dich-cabin-app-logo-features-and-store-link';
import { BRAND } from '@/components/format';
import Photo from '@/components/Photo';

// Trang giới thiệu app Android "Dịch Cabin" (công khai).
const TITLE = 'Dịch Cabin – Ứng dụng phiên dịch AI trực tiếp trên Android';
const DESCRIPTION = 'Dịch giọng nói trực tiếp, hội thoại 2 chiều, chép lời và làm biên bản cuộc họp, camera dịch chữ Trung, Nhật, Hàn, Anh.';
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/dich-cabin' },
  // Khai báo lại: openGraph/twitter của trang ghi đè cả khối của layout, không gộp.
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: '/dich-cabin', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

export const dynamic = 'force-dynamic';

export default function DichCabinPage() {
  const apk = dichCabinApk();
  return (
    <main>
      <DichCabinAppPromoBanner headingLevel={1} showLearnMore={false} apk={apk} apkUrl={DICH_CABIN_APK_URL} />

      <section className="border-b border-line bg-white">
        <div className="wrap flex flex-col items-start justify-between gap-4 py-8 sm:flex-row sm:items-center sm:py-10">
          <div>
            <span className="badge bg-accent/10 text-accent-deep">Không cần cài app</span>
            <h2 className="mt-2 text-xl font-bold text-ink sm:text-2xl">Dịch Cabin trực tiếp ngay trên trình duyệt web</h2>
            <p className="mt-1 text-sm text-muted">
              Thu từ micro hoặc âm thanh tab Zoom, Google Meet, YouTube; xem song ngữ và nghe giọng đọc bản dịch theo thời gian thực.
            </p>
          </div>
          <Link href="/app/cabin" className="btn-accent shrink-0 px-6 py-3 text-base">
            Dùng ngay trên web →
          </Link>
        </div>
      </section>

      <section className="wrap py-14 sm:py-20">
        <h2 className="text-center text-3xl font-bold">Làm được gì</h2>
        <Photo name="app" sizes="(min-width: 1024px) 1000px, 100vw"
          alt="Điện thoại đặt giữa hai người đang trao đổi, phiên dịch trực tiếp cuộc nói chuyện"
          className="mx-auto mt-8 aspect-[2/1] w-full max-w-5xl rounded-2xl bg-paper object-cover shadow-sm" />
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

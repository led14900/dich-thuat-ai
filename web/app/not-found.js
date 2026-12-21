import Link from 'next/link';
import Illustration from '@/components/Illustration';

export const metadata = { title: 'Không tìm thấy trang', robots: { index: false } };

export default function NotFound() {
  return (
    <main className="wrap py-16 text-center sm:py-24">
      <Illustration name="notfound" motion="bob" priority sizes="160px" alt="" className="mx-auto mb-4 h-auto w-36 sm:w-40" />
      <p className="text-sm font-semibold text-accent-dark">Lỗi 404</p>
      <h1 className="mt-2 text-2xl font-bold text-ink sm:text-3xl">Không tìm thấy trang</h1>
      <p className="mx-auto mt-3 max-w-md text-muted">Đường dẫn có thể đã sai hoặc trang đã bị xoá.</p>
      <p className="mx-auto mt-2 max-w-md text-muted">
        Tài liệu có thể đã bị xoá khỏi máy chủ, xem mục{' '}
        <Link href="/app/storage" className="font-medium text-accent-dark underline">Bản dịch đã lưu</Link>.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className="btn-ghost">Về trang chủ</Link>
        <Link href="/app" className="btn-accent">Mở trang dịch</Link>
      </div>
    </main>
  );
}

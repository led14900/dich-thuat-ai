'use client';

import Link from 'next/link';

// Lỗi khi hiển thị trang (phía máy chủ hoặc trình duyệt): thay trang lỗi tiếng Anh mặc định của Next.
export default function Error({ reset }) {
  return (
    <main className="wrap py-16 text-center sm:py-24">
      <h1 className="text-2xl font-bold text-ink sm:text-3xl">Có lỗi khi tải trang</h1>
      <p className="mx-auto mt-3 max-w-md text-muted">Bạn thử tải lại. Nếu vẫn lỗi, vui lòng quay lại sau ít phút.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => reset()} className="btn-accent">Thử lại</button>
        <Link href="/" className="btn-ghost">Về trang chủ</Link>
      </div>
    </main>
  );
}

import { revalidatePath } from 'next/cache';

export const dynamic = 'force-dynamic';

/**
 * Các trang giới thiệu dựng sẵn lúc build khi chưa có database và địa chỉ web thật. server.js gọi vào đây ngay khi
 * khởi động để dựng lại bằng cấu hình đang chạy. Mã ngẫu nhiên chỉ có trong tiến trình này.
 */
export async function POST(req) {
  const token = process.env.STARTUP_TOKEN;
  if (!token || req.headers.get('x-startup-token') !== token) return new Response(null, { status: 404 });
  revalidatePath('/', 'layout');
  return new Response(null, { status: 204 });
}

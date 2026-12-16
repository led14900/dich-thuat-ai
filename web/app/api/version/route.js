export const dynamic = 'force-dynamic';

/** Phiên bản của bản build đang chạy trên máy chủ (components/UpdateNotice so với bản trong trình duyệt). */
export function GET() {
  return Response.json({ version: process.env.APP_VERSION || '' }, { headers: { 'Cache-Control': 'no-store' } });
}

import fs from 'node:fs';
import { Readable } from 'node:stream';
import { DICH_CABIN_APK, dichCabinApk } from '@/server/apps';

export const dynamic = 'force-dynamic';

/** Tải APK Dịch Cabin. Chưa có file trên máy chủ thì chuyển sang trang giới thiệu. */
export async function GET() {
  const apk = dichCabinApk();
  // Location tương đối: sau Cloudflare Tunnel req.url là localhost, URL tuyệt đối sẽ trỏ sai.
  if (!apk) return new Response(null, { status: 302, headers: { Location: '/dich-cabin' } });
  const body = Readable.toWeb(fs.createReadStream(DICH_CABIN_APK));
  return new Response(body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(apk.size),
      'Content-Disposition': 'attachment; filename="DichCabin.apk"',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

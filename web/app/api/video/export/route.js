import { handler, requireUser, json } from '@/server/session';
import { contentDisposition } from '@/server/filename';
import { exportDocx, VideoError } from '@/server/video';

export const dynamic = 'force-dynamic';

const MAX_BODY = 20 * 1024 * 1024;

/**
 * Dựng file Word (chép lời có mốc thời gian) từ cues trình duyệt gửi lên; không lưu gì trên máy chủ.
 * Body JSON: { cues: [{start, end, text, translated}], format: 'docx', mode: 'translated'|'source'|'bilingual', title }
 */
export const POST = handler(async (req) => {
  await requireUser();
  if (Number(req.headers.get('content-length')) > MAX_BODY) return json({ error: 'Dữ liệu quá lớn.' }, 413);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  if (body.format && body.format !== 'docx') return json({ error: 'Chỉ hỗ trợ xuất .docx' }, 400);
  let buf;
  try {
    buf = await exportDocx({ cues: body.cues, mode: body.mode, title: body.title });
  } catch (e) {
    if (e instanceof VideoError) return json({ error: e.message }, e.status);
    throw e;
  }
  const base = Array.from(String(body.title || 'chep-loi').replace(/[^\p{L}\p{N} _.-]/gu, '').trim()).slice(0, 80).join('') || 'chep-loi';
  return new Response(buf, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Length': String(buf.length),
      'Content-Disposition': contentDisposition(`${base}.docx`, 'chep-loi.docx'),
      'Cache-Control': 'private, no-store',
    },
  });
});

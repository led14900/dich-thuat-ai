import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { handler, requireUser, json } from '@/server/session';
import { getJobForUser } from '@/server/ingest';
import { jobDir } from '@/server/db';

export const dynamic = 'force-dynamic';

const TYPES = {
  docx: ['ban-dich.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  md: ['ban-dich.md', 'text/markdown; charset=utf-8'],
};

export const GET = handler(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const job = getJobForUser(Number(id), u.id, u.isAdmin);
  if (!job) return json({ error: 'Không tìm thấy' }, 404);
  if (job.content_purged_at) return json({ error: 'Máy chủ không còn giữ bản dịch này. Bản dịch chỉ lưu trên trình duyệt đã mở nó.' }, 410);
  const format = new URL(req.url).searchParams.get('format') === 'md' ? 'md' : 'docx';
  const [file, type] = TYPES[format];
  const full = path.join(jobDir(job.id), file);
  const base = (job.file_name || 'ban-dich').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _.-]/gu, '')
    .trim().replace(/^\.+|\.+$/g, '').slice(0, 80) || 'ban-dich';
  const name = `${base} - ${job.target_lang}.${format}`;
  // Mở file MỘT lần rồi lấy kích thước và stream từ chính handle đó: worker có thể thay file (rename)
  // hoặc purge xoá thư mục giữa các bước; file đã mở vẫn đọc trọn, Content-Length khớp nội dung.
  let fh;
  try {
    fh = await fs.promises.open(full, 'r');
  } catch (err) {
    if (err.code === 'ENOENT') return json({ error: 'Bản dịch chưa sẵn sàng' }, 404);
    throw err;
  }
  let size;
  try {
    size = (await fh.stat()).size;
  } catch (err) {
    await fh.close().catch(() => {});
    throw err;
  }
  // Gửi dạng stream: file nhiều trăm trang không phải nạp cả vào RAM, không chặn server.
  return new Response(Readable.toWeb(fh.createReadStream()), {
    headers: {
      'Content-Length': String(size),
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="ban-dich.${format}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    },
  });
});

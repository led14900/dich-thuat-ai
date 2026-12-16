import { handler, requireUser, json } from '@/server/session';
import { createJob } from '@/server/ingest';
import { getDb, getSetting } from '@/server/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const u = await requireUser();
  const jobs = getDb().prepare(
    `SELECT id, kind, status, file_name, model_id, target_lang, mode, units_total, units_done,
       cost_micro, estimate_micro, error, created_at, finished_at, content_purged_at
     FROM jobs WHERE user_id = ? ORDER BY id DESC LIMIT 50`
  ).all(u.id);
  return json({ jobs });
});

export const POST = handler(async (req) => {
  const u = await requireUser();
  // Chặn file quá lớn TRƯỚC khi đọc cả request vào RAM (formData() đọc hết body).
  // Content-Length có thể vắng (chunked); khi đó vẫn còn kiểm tra file.size bên dưới và trong createJob.
  const maxMb = Number(getSetting('max_upload_mb')) || 50;
  const maxBytes = maxMb * 1024 * 1024;
  const len = Number(req.headers.get('content-length'));
  if (len > maxBytes + 1024 * 1024) return json({ error: `File quá lớn (tối đa ${maxMb} MB).` }, 413);
  const form = await req.formData();
  const opts = {
    modelId: String(form.get('modelId') || ''),
    targetLang: String(form.get('targetLang') || 'Vietnamese'),
    sourceLang: String(form.get('sourceLang') || 'auto'),
    mode: String(form.get('mode') || 'bilingual'),
    templateId: String(form.get('templateId') || 'default'),
  };
  const file = form.get('file');
  if (file && typeof file === 'object' && file.size > maxBytes) return json({ error: `File quá lớn (tối đa ${maxMb} MB).` }, 413);
  const input = file && typeof file === 'object' && file.size > 0
    ? { kind: 'file', fileName: file.name, buffer: Buffer.from(await file.arrayBuffer()) }
    : { kind: 'text', text: String(form.get('text') || '') };
  const r = await createJob(u, input, opts);
  return json(r, 201);
});

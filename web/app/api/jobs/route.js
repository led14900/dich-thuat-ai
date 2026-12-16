import { handler, requireUser, json } from '@/server/session';
import { createJob } from '@/server/ingest';
import { getDb, getSetting } from '@/server/db';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

const RECENT_MAX = 50;

export const GET = handler(async (req) => {
  const u = await requireUser();
  const { page, size, offset } = pageArgs(req, { size: 10, max: 50 });
  const db = getDb();
  // Chỉ 50 tài liệu mới nhất, trừ những cái người dùng đã xoá khỏi danh sách.
  const jobs = db.prepare(
    `SELECT * FROM (
       SELECT id, kind, status, file_name, model_id, target_lang, mode, units_total, units_done,
         cost_micro, estimate_micro, error, created_at, finished_at, content_purged_at
       FROM jobs WHERE user_id = ? AND hidden_at IS NULL ORDER BY id DESC LIMIT ?
     ) ORDER BY id DESC LIMIT ? OFFSET ?`
  ).all(u.id, RECENT_MAX, size, offset);
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM jobs WHERE user_id = ? AND hidden_at IS NULL').get(u.id);
  const total = Math.min(count, RECENT_MAX);
  // Có job đang chạy ở bất kỳ trang nào: giao diện cập nhật nhanh hơn.
  const active = !!db.prepare("SELECT 1 FROM jobs WHERE user_id = ? AND status IN ('queued', 'running') LIMIT 1").get(u.id);
  return json({ jobs, total, page, size, active, capped: count > RECENT_MAX });
});

export const POST = handler(async (req) => {
  const u = await requireUser();
  // Chặn file quá lớn TRƯỚC khi đọc cả request vào RAM (formData() đọc hết body).
  // Content-Length có thể vắng (chunked); khi đó vẫn còn kiểm tra file.size bên dưới và trong createJob.
  const maxMb = Number(getSetting('max_upload_mb')) || 50;
  const maxBytes = maxMb * 1024 * 1024;
  const limit = maxBytes + 1024 * 1024; // chừa chỗ cho các trường khác của form
  const tooBig = () => json({ error: `File quá lớn (tối đa ${maxMb} MB).` }, 413);
  const len = Number(req.headers.get('content-length'));
  if (len > limit) return tooBig();
  let form;
  if (len > 0) form = await req.formData();
  else {
    // Không có Content-Length (gửi kiểu chunked): đọc từng phần, quá giới hạn thì dừng ngay, không đọc hết vào RAM.
    const chunks = [];
    let size = 0;
    const reader = req.body?.getReader();
    for (;;) {
      const { done, value } = reader ? await reader.read() : { done: true };
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); return tooBig(); }
      chunks.push(value);
    }
    form = await new Request(req.url, {
      method: 'POST', headers: { 'content-type': req.headers.get('content-type') || '' }, body: Buffer.concat(chunks),
    }).formData();
  }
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

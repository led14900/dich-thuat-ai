import fs from 'fs';
import { handler, requireUser, json } from '@/server/session';
import { getDb } from '@/server/db';
import { pageArgs } from '@/server/paging';
import { purgeJob } from '@/server/retention';
import { readMultipart, precheckCreate, createVideoJob, listVideos, uploadTmpDir, videoSettings, VideoError } from '@/server/video';

export const dynamic = 'force-dynamic';

/** Danh sách video của người dùng, phân trang như tài liệu: { jobs, total, page, size, active, viewer_id }. */
export const GET = handler(async (req) => {
  const u = await requireUser();
  const { page, size, offset } = pageArgs(req, { size: 10, max: 50 });
  const r = listVideos(u.id, { size, offset });
  return json({ ...r, page, size, viewer_id: u.id });
});

function existingJob(userId, requestId) {
  const j = getDb().prepare(
    'SELECT j.id, j.estimate_micro, v.duration_sec FROM jobs j JOIN video_jobs v ON v.job_id = j.id WHERE j.user_id = ? AND j.request_id = ?'
  ).get(userId, requestId);
  return j ? { jobId: j.id, estimateMicro: j.estimate_micro, durationSec: j.duration_sec, duplicate: true } : null;
}

/**
 * Tạo job thuyết minh (multipart): url (YouTube) HOẶC file; sourceLang, targetLang, voice, aiVoice, vieneuVoice,
 * separate ('true' = tách nhạc nền), requestId. VieNeu: reviewReadings ('true' = duyệt cách đọc), lexicon (JSON [{term, say}]). Giọng riêng VieNeu: vieneuVoice='clone', cloneConsent='true', file voiceClip (≤ 2 MB).
 * File ghi thẳng ra đĩa theo luồng, dừng ngay khi vượt video_max_upload_mb.
 */
export const POST = handler(async (req) => {
  const u = await requireUser();
  const maxMb = videoSettings().maxUploadMb;
  const maxBytes = maxMb * 1024 * 1024;
  const len = Number(req.headers.get('content-length'));
  // video + giọng mẫu (≤ 2 MB) + phần chữ: cùng trần với readMultipart
  if (len > maxBytes + 4 * 1024 * 1024) return json({ error: `File quá lớn (tối đa ${maxMb} MB).` }, 413);
  // Gửi lại cùng requestId (mất mạng) phải trả job cũ, nên chưa chặn theo số việc đang chờ ở đây.
  try { precheckCreate(u, { active: false }); } catch (e) {
    if (e instanceof VideoError) return json({ error: e.message }, e.status);
    throw e;
  }
  const tmp = uploadTmpDir();
  try {
    let form;
    try {
      form = await readMultipart(req, { dir: tmp, maxBytes });
    } catch (e) {
      if (e instanceof VideoError) return json({ error: e.message }, e.status);
      throw e;
    }
    const { fields, file, clip } = form;
    const rid = String(fields.requestId || '');
    const requestId = /^[\w-]{8,64}$/.test(rid) ? rid : null;
    if (requestId) {
      const prev = existingJob(u.id, requestId);
      if (prev) return json(prev, 200);
    }
    const url = String(fields.url || '').trim();
    if (!file && !url) return json({ error: 'Hãy dán link YouTube hoặc chọn file video.' }, 400);
    const input = file ? { kind: 'file', path: file.path, name: file.name, mime: file.mime } : { kind: 'youtube', url };
    const opts = {
      sourceLang: fields.sourceLang, targetLang: fields.targetLang, voice: fields.voice, aiVoice: fields.aiVoice,
      vieneuVoice: fields.vieneuVoice, separate: fields.separate, cloneConsent: fields.cloneConsent, voiceClip: clip, requestId,
      reviewReadings: fields.reviewReadings, lexicon: fields.lexicon,
    };
    try {
      const r = await createVideoJob(u, input, opts);
      return json(r, 201);
    } catch (e) {
      const prev = requestId && /UNIQUE/.test(String(e?.message)) ? existingJob(u.id, requestId) : null;
      if (prev) return json(prev, 200);
      if (e instanceof VideoError) return json({ error: e.message }, e.status);
      throw e;
    }
  } finally {
    // lỗi dọn thư mục tạm không được che kết quả (job có thể đã tạo); sweep dọn lại sau
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { console.error('[video] dọn upload tạm:', e.code || e.message); }
  }
});

/**
 * Xoá hết video đã xong/lỗi/huỷ của người dùng (video đang xử lý giữ nguyên). → { ok, ids, kept }.
 * Trình duyệt xoá bản lưu của các id trả về.
 */
export const DELETE = handler(async (req) => {
  const u = await requireUser();
  // ?viewer= bắt buộc: tab đang hiển thị danh sách của tài khoản khác (đã đổi phiên ở tab khác) thì không xoá;
  // thiếu tham số (VD DELETE /api/video/ bị chuyển hướng về đây) cũng không xoá.
  const viewer = new URL(req.url).searchParams.get('viewer');
  if (viewer === null) return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  if (viewer !== String(u.id)) return json({ error: 'Tài khoản đã đổi, hãy tải lại trang.' }, 409);
  const d = getDb();
  const rows = d.prepare("SELECT id FROM jobs WHERE user_id = ? AND kind = 'video' AND hidden_at IS NULL AND status NOT IN ('queued', 'running')").all(u.id);
  const ids = [];
  const hide = d.prepare("UPDATE jobs SET hidden_at = datetime('now') WHERE id = ? AND user_id = ?");
  for (const { id } of rows) {
    if (!purgeJob(id)) continue;
    hide.run(id, u.id);
    ids.push(id);
  }
  const { kept } = d.prepare("SELECT COUNT(*) AS kept FROM jobs WHERE user_id = ? AND kind = 'video' AND hidden_at IS NULL").get(u.id);
  return json({ ok: true, ids, kept });
});

'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Illustration from '@/components/Illustration';
import { listVideoMeta, deleteVideo } from '@/components/localVideos';
import { deleteVideoJob } from '@/components/video/videoApi';
import { videoTitle, sizeLabel } from '@/components/video/labels';
import { clock } from '@/components/video/subtitles';
import { Spinner } from '@/components/Icons';

/** Video lồng tiếng lưu trong trình duyệt (IndexedDB riêng): dung lượng từng video, mở, xoá. */
export default function VideoStorage({ userId, langLabels = {}, onChange }) {
  const [videos, setVideos] = useState(null);
  const [busy, setBusy] = useState(null); // id video đang xoá, hoặc 'all'
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState('');

  const load = useCallback(async () => {
    try { setVideos((await listVideoMeta(userId)).sort((a, b) => b.size - a.size)); setLoadErr(''); }
    catch (e) { setLoadErr(e?.message || 'Không đọc được video đã lưu trên trình duyệt này.'); }
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  // Xoá bản tạm trên máy chủ (nếu còn). Trả false khi chưa xác nhận được (mất mạng, máy chủ lỗi).
  const dropServer = (id) => deleteVideoJob(id).then(() => true, (e) => e?.status === 400 || e?.status === 404);

  async function removeOne(v) {
    if (!confirm(`Xoá video "${videoTitle(v)}" khỏi trình duyệt này? Phụ đề và file lồng tiếng đã lưu sẽ mất. Bản tạm trên máy chủ (nếu còn) cũng bị xoá.`)) return;
    setBusy(v.id); setErr('');
    try {
      const ok = await dropServer(v.id);
      await deleteVideo(userId, v.id);
      setVideos((prev) => (prev || []).filter((x) => x.id !== v.id));
      if (!ok) setErr('Đã xoá trên trình duyệt. Chưa xoá được bản tạm trên máy chủ: máy chủ tự xoá khi hết hạn.');
      onChange?.();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(null); }
  }
  async function removeAll() {
    const list = videos || [];
    if (!confirm(`Xoá toàn bộ ${list.length} video đã lưu trên trình duyệt này? Bản tạm trên máy chủ (nếu còn) cũng bị xoá. Hãy tải về những file cần giữ trước.`)) return;
    setBusy('all'); setErr('');
    try {
      // Chỉ xoá đúng các video đã hỏi (tab khác vừa lưu thêm thì giữ).
      let serverFail = 0, localFail = 0;
      for (const v of list) {
        if (!(await dropServer(v.id))) serverFail++;
        await deleteVideo(userId, v.id).catch(() => { localFail++; });
      }
      await load();
      if (localFail) setErr(`Chưa xoá được ${localFail} video trên trình duyệt. Hãy thử lại.`);
      else if (serverFail) setErr(`Chưa xoá được bản tạm của ${serverFail} video trên máy chủ: máy chủ tự xoá khi hết hạn.`);
      onChange?.();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(null); }
  }

  const total = (videos || []).reduce((n, v) => n + v.size, 0);
  return (
    <section className="mt-8" aria-labelledby="vid-h">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="vid-h" className="text-lg font-bold">Video lồng tiếng</h2>
          <p className="text-sm text-muted">{videos ? `${videos.length} video · ${sizeLabel(total)}` : 'Đang đọc…'}</p>
        </div>
        <button onClick={removeAll} disabled={busy !== null || !videos?.length} className="btn-ghost text-red-700 disabled:opacity-50">{busy === 'all' && <Spinner />} Xoá toàn bộ video</button>
      </div>
      {err && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{err}</p>}
      <div className="card mt-3 overflow-hidden">
        {loadErr && <p className="p-6 text-sm text-red-700" role="alert">{loadErr} <button type="button" className="underline" onClick={load}>Thử lại</button></p>}
        {videos === null && !loadErr && <p className="p-6 text-sm text-muted"><Spinner /> Đang đọc bộ nhớ trình duyệt…</p>}
        {videos?.length === 0 && (
          <div className="p-6 text-center text-sm text-muted">
            <Illustration name="empty" motion="bob" sizes="120px" className="mx-auto mb-3 h-auto w-28" />
            <p>Trình duyệt này chưa lưu video nào.</p>
            <Link href="/app/video" className="btn-primary mt-4">Lồng tiếng video</Link>
          </div>
        )}
        {videos?.length > 0 && (
          <ul className="divide-y divide-line">
            {videos.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
                <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                  <Link href={`/app/video/${v.id}`} className="block truncate font-medium hover:text-accent-dark">{videoTitle(v)}</Link>
                  <div className="text-xs text-muted">{[langLabels[v.target_lang] || v.target_lang, v.duration_sec ? clock(v.duration_sec) : null, `${v.cues} câu`, v.complete ? null : 'chưa lưu đủ'].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="text-sm font-semibold tabular-nums">{sizeLabel(v.size)}</span>
                <button type="button" onClick={() => removeOne(v)} disabled={busy !== null} aria-label={`Xoá video ${videoTitle(v)}`}
                  className="inline-flex min-h-11 items-center gap-1 px-2 text-sm text-red-700 hover:underline disabled:opacity-50">{busy === v.id && <Spinner className="h-3 w-3" />}Xoá</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { listVideoMeta, deleteVideo, clearVideos } from '@/components/localVideos';
import { deleteVideoJob } from '@/components/video/videoApi';
import { videoTitle, sizeLabel } from '@/components/video/labels';
import { clock } from '@/components/video/subtitles';
import { Spinner } from '@/components/Icons';

/** Video thuyết minh lưu trong trình duyệt (IndexedDB riêng): dung lượng từng video, mở, xoá. */
export default function VideoStorage({ userId, langLabels = {}, onChange }) {
  const [videos, setVideos] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try { setVideos((await listVideoMeta(userId)).sort((a, b) => b.size - a.size)); }
    catch (e) { setErr(e?.message || 'Không đọc được video đã lưu.'); setVideos([]); }
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  async function removeOne(v) {
    if (!confirm(`Xoá video "${videoTitle(v)}" khỏi trình duyệt này? Phụ đề và file thuyết minh đã lưu sẽ mất.`)) return;
    setBusy(true); setErr('');
    try {
      await deleteVideoJob(v.id).catch(() => {}); // máy chủ còn bản tạm thì xoá luôn
      await deleteVideo(userId, v.id);
      setVideos((prev) => (prev || []).filter((x) => x.id !== v.id));
      onChange?.();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(false); }
  }
  async function removeAll() {
    if (!confirm(`Xoá toàn bộ ${videos.length} video đã lưu trên trình duyệt này? Hãy tải về những file cần giữ trước.`)) return;
    setBusy(true); setErr('');
    try {
      for (const v of videos) await deleteVideoJob(v.id).catch(() => {});
      await clearVideos(userId);
      setVideos([]);
      onChange?.();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(false); }
  }

  const total = (videos || []).reduce((n, v) => n + v.size, 0);
  return (
    <section className="mt-8" aria-labelledby="vid-h">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="vid-h" className="text-lg font-bold">Video thuyết minh</h2>
          <p className="text-sm text-muted">{videos ? `${videos.length} video · ${sizeLabel(total)}` : 'Đang đọc…'}</p>
        </div>
        <button onClick={removeAll} disabled={busy || !videos?.length} className="btn-ghost text-red-700 disabled:opacity-50">{busy && <Spinner />} Xoá toàn bộ video</button>
      </div>
      {err && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <div className="card mt-3 overflow-hidden">
        {videos === null && <p className="p-6 text-sm text-muted"><Spinner /> Đang đọc bộ nhớ trình duyệt…</p>}
        {videos?.length === 0 && (
          <div className="p-6 text-center text-sm text-muted">
            <p>Trình duyệt này chưa lưu video nào.</p>
            <Link href="/app/video" className="btn-primary mt-4">Thuyết minh video</Link>
          </div>
        )}
        {videos?.length > 0 && (
          <ul className="divide-y divide-line">
            {videos.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/app/video/${v.id}`} className="block truncate font-medium hover:text-accent-dark">{videoTitle(v)}</Link>
                  <div className="text-xs text-muted">{[langLabels[v.target_lang] || v.target_lang, v.duration_sec ? clock(v.duration_sec) : null, `${v.cues} câu`, v.complete ? null : 'chưa lưu đủ'].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="text-sm font-semibold tabular-nums">{sizeLabel(v.size)}</span>
                <button type="button" onClick={() => removeOne(v)} disabled={busy} className="min-h-11 px-2 text-sm text-red-700 hover:underline disabled:opacity-50">Xoá</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

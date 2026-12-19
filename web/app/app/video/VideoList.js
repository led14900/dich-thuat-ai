'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { price, dt, parseUtc } from '@/components/format';
import { Spinner } from '@/components/Icons';
import Pager from '@/components/Pager';
import { listVideoMeta, deleteVideo } from '@/components/localVideos';
import { listVideoJobs, deleteVideoJob, deleteAllVideoJobs } from '@/components/video/videoApi';
import { clock, partsSummary } from '@/components/video/subtitles';
import { VIDEO_STATUS, STAGE_LABEL, isActiveStatus, videoTitle } from '@/components/video/labels';

/** Sự kiện trên window báo danh sách video vừa đổi (VD vừa gửi video mới). */
export const VIDEOS_CHANGED = 'dichai:videos-changed';
const SIZE = 10;

export default function VideoList({ userId }) {
  const [jobs, setJobs] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [local, setLocal] = useState(() => new Map()); // id → bản lưu ở máy này
  const [offline, setOffline] = useState(false);       // không hỏi được máy chủ: hiện bản lưu ở máy này
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [tick, setTick] = useState(0);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    let alive = true, timer, fails = 0;
    const load = async () => {
      clearTimeout(timer);
      let next = null;
      const meta = await listVideoMeta(userId).catch(() => []);
      if (!alive) return;
      setLocal(new Map(meta.map((m) => [String(m.id), m])));
      try {
        const d = await listVideoJobs(page, SIZE);
        if (!alive) return;
        const list = d.jobs || [];
        if (!list.length && page > 1) { setPage((p) => Math.max(1, p - 1)); return; }
        setJobs(list); setTotal(Number(d.total) || list.length); setOffline(false); fails = 0;
        if (list.some((j) => isActiveStatus(j.status))) next = 4000;
      } catch (e) {
        if (!alive) return;
        if (e.status === 401 || e.status === 403) { setOffline(true); setJobs(null); return; }
        fails++;
        setOffline(true);
        // Mất mạng: vẫn hiện video đã lưu ở máy này.
        const sorted = [...meta].sort((a, b) => (parseUtc(b.created_at) || 0) - (parseUtc(a.created_at) || 0));
        setJobs(sorted.slice((page - 1) * SIZE, page * SIZE).map((m) => ({ ...m, status: m.complete ? 'done' : 'running' })));
        setTotal(sorted.length);
        next = Math.min(60_000, 4000 * 2 ** fails);
      }
      if (alive && next) timer = setTimeout(load, document.hidden ? Math.max(next, 15_000) : next);
    };
    load();
    const onFocus = () => { if (!document.hidden) load(); };
    window.addEventListener(VIDEOS_CHANGED, load);
    document.addEventListener('visibilitychange', onFocus);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener(VIDEOS_CHANGED, load); document.removeEventListener('visibilitychange', onFocus); };
  }, [userId, page, tick]);

  async function remove(j) {
    const name = videoTitle(j);
    if (busyIds.has(j.id) || !confirm(`Xoá "${name}"?\n\nPhụ đề và file thuyết minh đã lưu trên trình duyệt này sẽ bị xoá. Lịch sử credit vẫn giữ.`)) return;
    setBusyIds((s) => new Set(s).add(j.id));
    try {
      if (!offline) await deleteVideoJob(j.id);
      await deleteVideo(userId, j.id);
      setTick((t) => t + 1);
    } catch (e) { alert(e.message); }
    finally { setBusyIds((s) => { const n = new Set(s); n.delete(j.id); return n; }); }
  }

  async function removeAll() {
    if (clearing || !confirm('Xoá hết video đã xong?\n\nPhụ đề và file thuyết minh đã lưu trên trình duyệt này sẽ bị xoá. Video đang xử lý vẫn giữ. Lịch sử credit vẫn giữ.')) return;
    setClearing(true);
    try {
      const r = await deleteAllVideoJobs(userId);
      for (const id of r.ids || []) await deleteVideo(userId, id).catch(() => {});
      setPage(1);
      setTick((t) => t + 1);
    } catch (e) {
      if (e.status === 409) { window.location.reload(); return; } // phiên đã đổi tài khoản ở tab khác
      alert(e.message);
    } finally { setClearing(false); }
  }

  const canClear = !offline && !!jobs?.length && (total > jobs.length || jobs.some((j) => !isActiveStatus(j.status)));
  return (
    <aside className="card h-fit p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">Video của bạn</h2>
        {canClear && (
          <button type="button" onClick={removeAll} disabled={clearing}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
            {clearing && <Spinner className="h-3 w-3" />}Xoá hết
          </button>
        )}
      </div>
      {offline && <p className="mt-2 text-xs text-amber-800" role="status">Không tải được danh sách từ máy chủ. Đang hiện video đã lưu trên máy này.</p>}
      {jobs === null && !offline && (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Đang tải">
          {[0, 1, 2].map((i) => <div key={i}><div className="skeleton h-3.5 w-3/4" /><div className="skeleton mt-2 h-3 w-1/2" /></div>)}
        </div>
      )}
      {jobs?.length === 0 && <p className="mt-4 text-sm text-muted">Chưa có video nào.</p>}
      <ul className="mt-3 divide-y divide-line">
        {jobs?.map((j) => {
          const [label, cls] = VIDEO_STATUS[j.status] || [j.status, ''];
          const saved = local.get(String(j.id));
          const active = isActiveStatus(j.status);
          const sum = partsSummary(j.parts);
          const pct = Math.round(Math.max(0, Math.min(1, Number(j.progress) || 0)) * 100);
          return (
            <li key={j.id}>
              <Link href={`/app/video/${j.id}`} className="-mx-2 block rounded-lg px-2 pb-1.5 pt-3 transition-colors hover:bg-paper">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-1 text-sm font-medium [overflow-wrap:anywhere]">{videoTitle(saved?.title ? saved : j)}</span>
                  <span className={`badge shrink-0 gap-1 ${cls}`}>{j.status === 'running' && <Spinner className="h-3 w-3" />}{label}</span>
                </div>
                <div className="mt-1 flex justify-between gap-2 text-xs text-muted">
                  <span className="min-w-0 truncate">
                    {j.source?.kind === 'youtube' ? 'YouTube' : 'File'}
                    {j.duration_sec ? ` · ${clock(j.duration_sec)}` : ''}
                    {active && sum.total > 1 ? ` · ${sum.done}/${sum.total} phần` : active && j.stage ? ` · ${STAGE_LABEL[j.stage] || ''}` : ''}
                    {j.created_at ? ` · ${dt(j.created_at)}` : ''}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">{price(j.cost_micro)}</span>
                </div>
                {active && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
                    {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
                  </div>
                )}
              </Link>
              {!active && (
                <div className="flex items-center justify-between gap-2 pb-1 text-xs">
                  {saved ? <span className="text-emerald-700">{saved.complete ? 'Đã lưu trên trình duyệt này' : 'Đã lưu một phần'}</span>
                    : j.status === 'done' ? <Link href={`/app/video/${j.id}`} className="text-accent-dark">Mở để lưu kết quả</Link>
                    : <span />}
                  <button type="button" onClick={() => remove(j)} disabled={busyIds.has(j.id)} aria-label={`Xoá ${videoTitle(j)}`}
                    className="inline-flex min-h-11 items-center gap-1 px-2 text-red-700 hover:underline disabled:opacity-50">
                    {busyIds.has(j.id) && <Spinner className="h-3 w-3" />}Xoá
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Pager page={page} size={SIZE} total={total} onPage={(p) => { setJobs(null); setPage(p); }} compact className="mt-3 border-t border-line pt-3" />
    </aside>
  );
}

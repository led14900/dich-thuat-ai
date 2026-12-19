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
import Illustration from '@/components/Illustration';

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
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    let alive = true, timer, fails = 0, seq = 0;
    const load = async () => {
      clearTimeout(timer);
      const my = ++seq; // chỉ lần tải mới nhất được cập nhật (lần cũ về muộn thì bỏ)
      const live = () => alive && my === seq;
      let next = null;
      const [metaR, jobsR] = await Promise.allSettled([listVideoMeta(userId), listVideoJobs(page, SIZE)]);
      if (!live()) return;
      const meta = metaR.status === 'fulfilled' ? metaR.value : [];
      setLocal(new Map(meta.map((m) => [String(m.id), m])));
      if (jobsR.status === 'fulfilled') {
        const d = jobsR.value;
        // Phiên đã đổi sang tài khoản khác (tab khác): không ghép danh sách với bản lưu của tài khoản này.
        if (d.viewer_id != null && String(d.viewer_id) !== String(userId)) { window.location.reload(); return; }
        const list = d.jobs || [];
        const last = Math.max(1, Math.ceil((Number(d.total) || 0) / SIZE));
        if (!list.length && page > 1) { setPage(Math.min(page - 1, last)); return; }
        setJobs(list); setTotal(Number(d.total) || list.length); setOffline(false); setAuthError(''); fails = 0;
        if (list.some((j) => isActiveStatus(j.status))) next = 4000;
      } else {
        const e = jobsR.reason;
        if (e?.status === 401 || e?.status === 403) {
          setOffline(false); setJobs([]); setTotal(0);
          setAuthError(e.status === 401 ? 'Phiên đăng nhập đã hết, hãy tải lại trang và đăng nhập lại.' : (e.message || 'Không có quyền xem danh sách.'));
          return;
        }
        fails++;
        setOffline(true);
        // Mất mạng: vẫn hiện video đã lưu ở máy này (bản lưu dở không chứng minh máy chủ còn đang xử lý).
        const sorted = [...meta].sort((a, b) => (parseUtc(b.created_at) || 0) - (parseUtc(a.created_at) || 0));
        const last = Math.max(1, Math.ceil(sorted.length / SIZE));
        if (page > last) { setPage(last); return; }
        setJobs(sorted.slice((page - 1) * SIZE, page * SIZE).map((m) => ({ ...m, status: m.complete ? (m.status || 'done') : 'partial' })));
        setTotal(sorted.length);
        next = Math.min(60_000, 4000 * 2 ** fails);
      }
      if (live() && next) timer = setTimeout(load, document.hidden ? Math.max(next, 15_000) : next);
    };
    load();
    const onFocus = () => { if (!document.hidden) load(); };
    window.addEventListener(VIDEOS_CHANGED, load);
    document.addEventListener('visibilitychange', onFocus);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener(VIDEOS_CHANGED, load); document.removeEventListener('visibilitychange', onFocus); };
  }, [userId, page, tick]);

  const titleOf = (j) => videoTitle(local.get(String(j.id))?.title ? local.get(String(j.id)) : j);

  async function remove(j) {
    const name = titleOf(j);
    const msg = offline
      ? `Xoá bản lưu "${name}" trên máy này?\n\nĐang mất kết nối: video trên máy chủ chưa bị xoá, sẽ hiện lại khi có mạng.`
      : `Xoá "${name}"?\n\nPhụ đề và file lồng tiếng đã lưu trên trình duyệt này sẽ bị xoá. Lịch sử credit vẫn giữ.`;
    if (clearing || busyIds.has(j.id) || !confirm(msg)) return;
    setBusyIds((s) => new Set(s).add(j.id));
    try {
      if (!offline) { await deleteVideoJob(j.id); setTick((t) => t + 1); } // máy chủ đã xoá: luôn tải lại danh sách
      await deleteVideo(userId, j.id).catch(() => {
        throw new Error(offline ? 'Chưa xoá được bản lưu trên trình duyệt. Hãy thử lại.' : 'Đã xoá trên máy chủ nhưng chưa xoá được bản lưu trên trình duyệt. Hãy thử lại.');
      });
      setTick((t) => t + 1);
    } catch (e) { alert(e.message); }
    finally { setBusyIds((s) => { const n = new Set(s); n.delete(j.id); return n; }); }
  }

  async function removeAll() {
    if (clearing || busyIds.size || !confirm('Xoá hết video đã xong?\n\nPhụ đề và file lồng tiếng đã lưu trên trình duyệt này sẽ bị xoá. Video đang xử lý vẫn giữ. Lịch sử credit vẫn giữ.')) return;
    setClearing(true);
    try {
      const r = await deleteAllVideoJobs(userId);
      let failed = 0;
      for (const id of r.ids || []) await deleteVideo(userId, id).catch(() => { failed++; });
      setPage(1);
      setTick((t) => t + 1);
      if (failed) alert(`Chưa xoá được ${failed} bản lưu trên trình duyệt. Hãy xoá trong mục Bộ nhớ trình duyệt.`);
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
          <button type="button" onClick={removeAll} disabled={clearing || busyIds.size > 0}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border sm:min-h-9 border-line bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
            {clearing && <Spinner className="h-3 w-3" />}Xoá hết
          </button>
        )}
      </div>
      {offline && <p className="mt-2 text-xs text-amber-800" role="status">Không tải được danh sách từ máy chủ. Đang hiện video đã lưu trên máy này.</p>}
      {authError && <p className="mt-2 text-xs text-red-700" role="alert">{authError}</p>}
      {jobs === null && !offline && (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Đang tải">
          {[0, 1, 2].map((i) => <div key={i}><div className="skeleton h-3.5 w-3/4" /><div className="skeleton mt-2 h-3 w-1/2" /></div>)}
        </div>
      )}
      {jobs?.length === 0 && !authError && (
        <div className="mt-4 flex items-center gap-3">
          <Illustration name="empty" motion="bob" sizes="64px" className="h-auto w-14 shrink-0" />
          <p className="text-sm text-muted">Chưa có video nào.</p>
        </div>
      )}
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
                  <span className="line-clamp-1 text-sm font-medium [overflow-wrap:anywhere]">{titleOf(j)}</span>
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
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label="Tiến độ"
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct > 0 ? pct : undefined}>
                    {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
                  </div>
                )}
              </Link>
              {!active && (
                <div className="flex items-center justify-between gap-2 pb-1 text-xs">
                  {saved ? <span className="text-emerald-700">{saved.complete ? 'Đã lưu trên trình duyệt này' : 'Đã lưu một phần'}</span>
                    : j.status === 'done' ? <Link href={`/app/video/${j.id}`} className="text-accent-dark">Mở để lưu kết quả</Link>
                    : <span />}
                  <button type="button" onClick={() => remove(j)} disabled={clearing || busyIds.has(j.id)} aria-label={`Xoá ${titleOf(j)}`}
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

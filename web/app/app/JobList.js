'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { credit, dt, STATUS, KIND } from '@/components/format';
import { Spinner } from '@/components/Icons';
import { listDocIds, deleteDoc, clearDocs } from '@/components/localDocs';
import Pager from '@/components/Pager';

export default function JobList({ userId }) {
  const [jobs, setJobs] = useState(null);
  const [saved, setSaved] = useState(new Set()); // job có bản dịch trong trình duyệt này
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const SIZE = 10;

  useEffect(() => {
    let alive = true, timer, fails = 0;
    const load = async () => {
      let next = 15000;
      try {
        const r = await fetch(`/api/jobs?page=${page}&size=${SIZE}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const { jobs, total, active } = await r.json();
        if (!alive) return;
        // Trang đang xem bị trống (VD vừa xoá hết ở trang cuối): lùi về trang trước.
        if (!jobs?.length && page > 1) { setPage(p => Math.max(1, p - 1)); return; }
        setTotal(total || 0);
        fails = 0;
        setFailed(false);
        setJobs(jobs || []);
        listDocIds(userId).then(ids => { if (alive) setSaved(ids); }).catch(() => {});
        if (active || (jobs || []).some(j => j.status === 'queued' || j.status === 'running')) next = 3000;
      } catch {
        // Lỗi mạng/máy chủ: thử lại thưa dần, đừng để danh sách treo ở khung chờ mãi.
        fails++;
        next = Math.min(60000, 3000 * 2 ** fails);
        if (alive) setFailed(true);
      }
      if (alive) timer = setTimeout(load, document.hidden ? Math.max(next, 15000) : next);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [userId, page]);

  // Xoá bản dịch lưu trong trình duyệt cho nhẹ máy. Máy chủ không giữ bản sao nên xoá là mất hẳn.
  async function removeSaved(j) {
    if (!confirm(`Xoá bản dịch "${j.file_name}" khỏi trình duyệt này? Máy chủ không giữ bản sao nên sẽ không mở lại được.`)) return;
    try { await deleteDoc(userId, j.id); setSaved(await listDocIds(userId)); } catch (e) { alert(e.message); }
  }
  async function removeAllSaved() {
    if (!confirm(`Xoá toàn bộ ${saved.size} bản dịch đã lưu trên trình duyệt này? Máy chủ không giữ bản sao nên sẽ không mở lại được. Hãy tải về những file cần giữ trước.`)) return;
    try { await clearDocs(userId); setSaved(new Set()); } catch (e) { alert(e.message); }
  }

  return (
    <aside className="card h-fit p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-bold">Tài liệu gần đây</h2>
        {saved.size > 0 && (
          <button onClick={removeAllSaved} className="text-xs text-red-700 hover:underline">Xoá tất cả bản lưu ({saved.size})</button>
        )}
      </div>
      {failed && <p className="mt-3 text-xs text-amber-800" role="status">Không tải được danh sách, đang thử lại…</p>}
      {jobs === null && !failed && (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Đang tải">
          {[0, 1, 2].map(i => <div key={i}><div className="skeleton h-3.5 w-3/4" /><div className="skeleton mt-2 h-3 w-1/2" /></div>)}
        </div>
      )}
      {jobs?.length === 0 && <p className="mt-4 text-sm text-muted">Chưa có tài liệu nào.</p>}
      <ul className="mt-3 divide-y divide-line">
        {jobs?.map(j => {
          const [label, cls] = STATUS[j.status] || [j.status, ''];
          const pct = j.units_total ? Math.round((j.units_done / j.units_total) * 100) : 0;
          return (
            <li key={j.id}>
              <Link href={`/app/jobs/${j.id}`} className="-mx-2 block rounded-lg px-2 py-3 transition-colors hover:bg-paper">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-1 text-sm font-medium">{j.file_name}</span>
                  <span className={`badge shrink-0 gap-1 ${cls}`}>{j.status === 'running' && <Spinner className="h-3 w-3" />}{label}</span>
                </div>
                <div className="mt-1 flex justify-between text-xs text-muted">
                  <span>{KIND[j.kind]} · {j.units_done}/{j.units_total} · {dt(j.created_at)}</span>
                  <span>{credit(j.cost_micro)} cr</span>
                </div>
                {!saved.has(j.id) && (
                  <div className="mt-0.5 text-xs">
                    {j.content_purged_at ? <span className="text-muted">Không có trên trình duyệt này</span>
                      : j.status === 'done' ? <span className="text-accent-dark">Mở để lưu bản dịch</span> : null}
                  </div>
                )}
                {j.status === 'running' && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
                    {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
                  </div>
                )}
              </Link>
              {/* Nút Xoá nằm ngoài Link: không lồng nút bấm trong thẻ <a>. */}
              {saved.has(j.id) && (
                <div className="-mt-2 flex items-center justify-between gap-2 pb-2 text-xs">
                  <span className="text-emerald-700">Đã lưu trên trình duyệt này</span>
                  <button onClick={() => removeSaved(j)} className="-my-2 min-h-9 px-2 text-red-700 hover:underline" aria-label={`Xoá bản dịch ${j.file_name} khỏi trình duyệt`}>Xoá</button>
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

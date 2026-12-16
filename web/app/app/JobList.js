'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { credit, dt, STATUS, KIND } from '@/components/format';
import { Spinner } from '@/components/Icons';
import { listDocIds } from '@/components/localDocs';

export default function JobList({ userId }) {
  const [jobs, setJobs] = useState(null);
  const [saved, setSaved] = useState(new Set()); // job có bản dịch trong trình duyệt này

  useEffect(() => {
    let timer;
    const load = async () => {
      const r = await fetch('/api/jobs', { cache: 'no-store' });
      if (r.ok) {
        const { jobs } = await r.json();
        setJobs(jobs);
        listDocIds(userId).then(setSaved).catch(() => {});
        const active = jobs.some(j => j.status === 'queued' || j.status === 'running');
        timer = setTimeout(load, active ? 3000 : 15000);
      }
    };
    load();
    return () => clearTimeout(timer);
  }, []);

  return (
    <aside className="card h-fit p-5">
      <h2 className="font-bold">Tài liệu gần đây</h2>
      {jobs === null && (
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
                <div className="mt-0.5 text-xs">
                  {saved.has(j.id) ? <span className="text-emerald-700">Đã lưu trên trình duyệt này</span>
                    : j.content_purged_at ? <span className="text-muted">Không có trên trình duyệt này</span>
                    : j.status === 'done' ? <span className="text-accent-dark">Mở để lưu bản dịch</span> : null}
                </div>
                {j.status === 'running' && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
                    {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
                  </div>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

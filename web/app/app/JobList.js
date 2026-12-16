'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { credit, dt, STATUS, KIND } from '@/components/format';

export default function JobList() {
  const [jobs, setJobs] = useState(null);

  useEffect(() => {
    let timer;
    const load = async () => {
      const r = await fetch('/api/jobs', { cache: 'no-store' });
      if (r.ok) {
        const { jobs } = await r.json();
        setJobs(jobs);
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
      {jobs === null && <p className="mt-4 text-sm text-muted">Đang tải…</p>}
      {jobs?.length === 0 && <p className="mt-4 text-sm text-muted">Chưa có tài liệu nào.</p>}
      <ul className="mt-3 divide-y divide-line">
        {jobs?.map(j => {
          const [label, cls] = STATUS[j.status] || [j.status, ''];
          const pct = j.units_total ? Math.round((j.units_done / j.units_total) * 100) : 0;
          return (
            <li key={j.id}>
              <Link href={`/app/jobs/${j.id}`} className="block py-3 hover:opacity-80">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-1 text-sm font-medium">{j.file_name}</span>
                  <span className={`badge shrink-0 ${cls}`}>{label}</span>
                </div>
                <div className="mt-1 flex justify-between text-xs text-muted">
                  <span>{KIND[j.kind]} · {j.units_done}/{j.units_total} · {dt(j.created_at)}</span>
                  <span>{credit(j.cost_micro)} cr</span>
                </div>
                {j.status === 'running' && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} /></div>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

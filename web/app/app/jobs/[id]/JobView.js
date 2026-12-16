'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Markdown from '@/components/Markdown';
import { credit, num, dt, usd, STATUS, KIND, MODE_LABEL } from '@/components/format';

export default function JobView({ id }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(0);
  const [acting, setActing] = useState(false);
  const router = useRouter();

  const load = useCallback(async () => {
    const r = await fetch(`/api/jobs/${id}`, { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok) { setErr(d.error); return null; }
    setData(d);
    return d;
  }, [id]);

  useEffect(() => {
    let timer, alive = true;
    const tick = async () => {
      const d = await load();
      if (alive && d && ['queued', 'running'].includes(d.job.status)) timer = setTimeout(tick, 2500);
      // Xong job: làm mới header để số dư credit cập nhật.
      else if (alive && d) router.refresh();
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [load, router]);

  async function act(action) {
    setActing(true);
    const r = await fetch(`/api/jobs/${id}/${action}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) alert(d.error || 'Có lỗi xảy ra');
    setActing(false);
    const fresh = await load();
    if (fresh && ['queued', 'running'].includes(fresh.job.status)) {
      // khởi động lại vòng cập nhật
      const again = async () => { const x = await load(); if (x && ['queued', 'running'].includes(x.job.status)) setTimeout(again, 2500); };
      setTimeout(again, 2500);
    }
  }

  if (err) return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">{err}</main>;
  if (!data) return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">Đang tải…</main>;

  const { job, units } = data;
  const [label, cls] = STATUS[job.status] || [job.status, ''];
  const pct = job.units_total ? Math.round((job.units_done / job.units_total) * 100) : 0;
  const active = job.status === 'queued' || job.status === 'running';
  const hasOutput = !active && units.some(u => u.status === 'done');
  const unitName = job.kind === 'pdf' ? 'Trang' : 'Phần';
  const shown = units[open];

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <Link href="/app" className="text-sm text-muted hover:text-ink">← Dịch tài liệu khác</Link>

      <div className="card mt-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">{job.file_name}</h1>
            <p className="mt-1 text-sm text-muted">
              {KIND[job.kind]} · {job.source_lang === 'auto' ? 'Tự nhận diện' : job.source_lang} → {job.target_lang} · {MODE_LABEL[job.mode]} · {job.model_id}
            </p>
          </div>
          <span className={`badge px-3 py-1 text-sm ${cls}`}>{label}</span>
        </div>

        <div className="mt-6">
          <div className="flex justify-between text-sm"><span>{job.units_done}/{job.units_total} {unitName.toLowerCase()}</span><span>{pct}%</span></div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-paper"><div className={`h-full transition-all ${active ? 'bg-accent' : 'bg-ink'}`} style={{ width: `${pct}%` }} /></div>
        </div>

        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-4">
          <div><dt className="text-muted">Token vào</dt><dd className="text-lg font-semibold">{num(job.input_tokens)}</dd></div>
          <div><dt className="text-muted">Token ra</dt><dd className="text-lg font-semibold">{num(job.output_tokens)}</dd></div>
          <div><dt className="text-muted">Đã trừ</dt><dd className="text-lg font-semibold text-accent-dark">{credit(job.cost_micro)} credit</dd></div>
          <div><dt className="text-muted">Ước tính ban đầu</dt><dd className="text-lg font-semibold text-muted">~{credit(job.estimate_micro)}</dd></div>
        </dl>
        <p className="mt-2 text-xs text-muted">Đơn giá chốt lúc tạo: vào {usd(job.input_price_per_m)}, ra {usd(job.output_price_per_m)} / 1M token · Tạo lúc {dt(job.created_at)}</p>

        {job.error && <p className={`mt-4 rounded-lg p-3 text-sm ${job.status === 'done' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'}`}>{job.error}</p>}

        <div className="mt-6 flex flex-wrap gap-3 border-t border-line pt-5">
          {hasOutput && (
            <>
              <a href={`/api/jobs/${job.id}/download?format=docx`} className="btn-accent">Tải file Word (.docx)</a>
              <a href={`/api/jobs/${job.id}/download?format=md`} className="btn-ghost">Tải Markdown</a>
            </>
          )}
          {active && <button onClick={() => act('cancel')} disabled={acting || job.cancel_requested} className="btn-ghost">{job.cancel_requested ? 'Đang dừng…' : 'Huỷ'}</button>}
          {['out_of_credit', 'cancelled', 'failed'].includes(job.status) && units.some(u => u.status !== 'done') && (
            <button onClick={() => act('resume')} disabled={acting} className="btn-primary">Dịch tiếp phần còn lại</button>
          )}
          {job.status === 'out_of_credit' && <Link href="/app/billing" className="btn-ghost">Nạp credit</Link>}
        </div>
      </div>

      <div className="card mt-6 grid overflow-hidden md:grid-cols-[180px_1fr]">
        <ul className="max-h-[600px] overflow-y-auto border-b border-line md:border-r md:border-b-0">
          {units.map((u, i) => (
            <li key={u.idx}>
              <button onClick={() => setOpen(i)} className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm ${open === i ? 'bg-accent/10 font-semibold' : 'hover:bg-paper'}`}>
                <span>{unitName} {u.idx + 1}</span>
                <span className={`h-2 w-2 rounded-full ${u.status === 'done' ? 'bg-emerald-500' : u.status === 'failed' ? 'bg-red-500' : u.status === 'running' ? 'animate-pulse bg-blue-500' : 'bg-line'}`} />
              </button>
            </li>
          ))}
        </ul>
        <div className="min-h-64 p-6">
          {shown && (
            <>
              <div className="mb-3 flex flex-wrap justify-between gap-2 text-xs text-muted">
                <span>{unitName} {shown.idx + 1}</span>
                {shown.status === 'done' && <span>{num(shown.input_tokens)} vào · {num(shown.output_tokens)} ra · {credit(shown.cost_micro)} credit</span>}
              </div>
              {shown.status === 'done' && <UnitPreview unit={shown} mode={job.mode} target={job.target_lang} />}
              {shown.status === 'failed' && <p className="text-sm text-red-700">Lỗi: {shown.error} (không tính tiền)</p>}
              {shown.status === 'running' && <p className="text-sm text-muted">Đang dịch…</p>}
              {shown.status === 'pending' && <p className="text-sm text-muted">Chưa dịch.</p>}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

/** Xem trước một trang/đoạn theo đúng kiểu bản dịch đã chọn. */
function UnitPreview({ unit, mode, target }) {
  let sections = null;
  if (mode !== 'clean' && unit.sections_json) {
    try { sections = JSON.parse(unit.sections_json).filter(s => s.original?.trim() || s.translation?.trim()); } catch {}
  }
  if (!sections?.length) return <Markdown text={unit.markdown} />;

  if (mode === 'two-column') {
    return (
      <div className="overflow-hidden rounded-lg border border-line">
        <div className="grid grid-cols-2 bg-paper text-xs font-semibold uppercase tracking-wide text-muted">
          <div className="px-4 py-2">Bản gốc</div><div className="border-l border-line px-4 py-2">{target}</div>
        </div>
        {sections.map((s, i) => (
          <div key={i} className="grid grid-cols-2 border-t border-line">
            <div className="px-4 py-3"><Markdown text={s.original} /></div>
            <div className="border-l border-line bg-accent/5 px-4 py-3"><Markdown text={s.translation} /></div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {sections.map((s, i) => (
        <div key={i}>
          <Markdown text={s.original} />
          <div className="mt-1.5 border-l-2 border-blue-300 pl-3 italic"><Markdown text={s.translation} className="doc-translation" /></div>
        </div>
      ))}
    </div>
  );
}

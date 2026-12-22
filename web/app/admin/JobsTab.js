'use client';
import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { credit, num, dt, STATUS, KIND, MODE_LABEL, jobHref } from '@/components/format';
import Pager from '@/components/Pager';
import { api, KpiRow, Chips, Panel, Bar, ErrorBox, ago } from './ui';

/** Trạng thái, số phần xong / lỗi và thanh tiến độ của một job. */
function Progress({ j }) {
  const failed = j.units_failed || 0;
  const pct = j.units_total ? Math.round((j.units_done + failed) / j.units_total * 100) : 0;
  const [label, cls] = STATUS[j.status] || [j.status, ''];
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className={`badge whitespace-nowrap ${cls}`}>{label}</span>
        <span className="whitespace-nowrap text-xs tabular-nums text-muted">{j.units_done}/{j.units_total}{failed > 0 && <span className="text-red-700"> · {failed} lỗi</span>}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper">
        <div className={`h-full rounded-full ${j.status === 'failed' ? 'bg-red-400' : j.status === 'done' ? 'bg-emerald-500' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
      </div>
    </>
  );
}

export default function JobsTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0); // bấm "Thử lại" hoặc tự làm mới
  useEffect(() => { setPage(1); }, [status, q]);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current; // gõ nhanh / chuyển trang nhanh: chỉ nhận phản hồi mới nhất
    const t = setTimeout(() => {
      api(`/api/admin/jobs?status=${status}&q=${encodeURIComponent(q)}&page=${page}&size=50`)
        .then(r => { if (n === seq.current) { setD(r); setErr(''); } })
        .catch(e => { if (n === seq.current) setErr(e.message); });
    }, 250);
    return () => clearTimeout(t);
  }, [status, q, page, tick]);
  // Có job đang chạy thì tự làm mới mỗi 10 giây (tab đang mở), để thấy tiến độ mà không phải tải lại trang.
  const active = (d?.byStatus?.queued || 0) + (d?.byStatus?.running || 0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (!document.hidden) setTick(x => x + 1); }, 10_000);
    return () => clearInterval(t);
  }, [active]);

  const s = d?.stats;
  const bs = d?.byStatus || {};
  const all = Object.values(bs).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-5">
      <KpiRow loading={!s} items={s ? [
        { label: 'Đang chạy / chờ', value: num(active), sub: active ? 'Tự làm mới mỗi 10 giây' : 'Hàng đợi trống', icon: '⚙️', tone: 'accent' },
        { label: 'Job hôm nay', value: num(s.today), icon: '📄' },
        { label: 'Lỗi 24 giờ', value: num(s.failed_day), sub: s.failed_day ? 'Chọn "Lỗi" ở ô lọc để xem' : 'Không có', icon: '⚠️', tone: s.failed_day ? 'danger' : 'default' },
        { label: 'Chi phí AI 30 ngày', value: `${credit(s.month_cost, 2)} cr`, sub: `${num(s.month_tokens)} token`, icon: '💸' },
        { label: 'Trang/phần 30 ngày', value: num(s.month_units), sub: s.month_units ? `~${credit(s.month_cost / s.month_units)} cr mỗi trang` : '', icon: '📚' },
      ] : []} />

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
        <div className="card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line p-4">
            <input className="input min-w-0 flex-1 sm:max-w-sm" type="search" placeholder="Tìm theo email hoặc tên file…" aria-label="Tìm job" value={q} onChange={e => setQ(e.target.value)} />
            <Chips label="Lọc theo trạng thái" value={status} onChange={setStatus} options={[
              ['all', 'Tất cả', all], ['active', 'Đang chạy', active], ['done', 'Hoàn tất', bs.done || 0],
              ['failed', 'Lỗi', bs.failed || 0], ['out_of_credit', 'Hết credit', bs.out_of_credit || 0], ['cancelled', 'Đã huỷ', bs.cancelled || 0],
            ]} />
          </div>
          {err && <div className="p-4"><ErrorBox error={err} onRetry={() => setTick(t => t + 1)} /></div>}
          {/* Điện thoại: mỗi job một thẻ đủ thông tin, không phải kéo ngang hay ẩn cột. */}
          <ul className="divide-y divide-line sm:hidden">
            {!d && !err && Array.from({ length: 6 }, (_, k) => <li key={k} className="p-4"><div className="skeleton h-12" /></li>)}
            {d?.jobs.length === 0 && <li className="px-4 py-12 text-center text-sm text-muted">Không có job nào ở mục này.</li>}
            {d?.jobs.map(j => (
              <li key={j.id} className="p-4 text-sm">
                <div className="flex items-center gap-2">
                  <span className="badge shrink-0 bg-paper text-muted">{KIND[j.kind] || j.kind}</span>
                  <Link href={jobHref(j.id, j.kind)} className="flex min-h-11 min-w-0 flex-1 items-center font-medium"><span className="truncate">{j.file_name || `Job #${j.id}`}</span></Link>
                  <span className="shrink-0 font-semibold tabular-nums">{credit(j.cost_micro)} cr</span>
                </div>
                <p className="truncate text-xs text-muted">#{j.id} · {j.email} · {ago(j.created_at)}</p>
                <p className="mt-1 text-xs text-muted">{j.model_label || j.model_id} · {MODE_LABEL[j.mode] || j.mode} · {j.source_lang === 'auto' ? 'tự nhận diện' : j.source_lang} → {j.target_lang}</p>
                <p className="text-xs tabular-nums text-muted">{num(j.input_tokens)} token vào · {num(j.output_tokens)} token ra</p>
                <div className="mt-2"><Progress j={j} /></div>
                {j.error && <p className="mt-1.5 line-clamp-3 text-xs text-red-600">{j.error}</p>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead className="bg-paper text-left text-xs uppercase text-muted">
                <tr><th className="px-4 py-2">Tài liệu</th><th className="hidden px-4 py-2 lg:table-cell">Model · kiểu</th><th className="px-4 py-2">Tiến độ</th><th className="hidden px-4 py-2 text-right md:table-cell">Token vào/ra</th><th className="px-4 py-2 text-right">Credit</th></tr>
              </thead>
              <tbody>
                {!d && !err && Array.from({ length: 6 }, (_, k) => <tr key={k} className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-3/4" /></td></tr>)}
                {d?.jobs.length === 0 && <tr><td colSpan={5} className="px-4 py-12 text-center text-muted"><div className="text-3xl" aria-hidden>📭</div><p className="mt-2">Không có job nào ở mục này.</p></td></tr>}
                {d?.jobs.map(j => (
                    <tr key={j.id} className="border-t border-line align-top">
                      <td className="max-w-[22rem] px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="badge shrink-0 bg-paper text-muted">{KIND[j.kind] || j.kind}</span>
                          <Link href={jobHref(j.id, j.kind)} className="truncate font-medium hover:text-accent-dark hover:underline">{j.file_name || `Job #${j.id}`}</Link>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted">#{j.id} · {j.email} · {ago(j.created_at)}</div>
                        {j.error && <div className="mt-1 line-clamp-2 text-xs text-red-600" title={j.error}>{j.error}</div>}
                      </td>
                      <td className="hidden px-4 py-2.5 text-xs lg:table-cell">
                        <div className="font-medium text-ink">{j.model_label || j.model_id}</div>
                        <div className="text-muted">{MODE_LABEL[j.mode] || j.mode} · {j.source_lang === 'auto' ? 'tự nhận diện' : j.source_lang} → {j.target_lang}</div>
                      </td>
                      <td className="min-w-[7.5rem] px-4 py-2.5">
                        <Progress j={j} />
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-xs tabular-nums text-muted md:table-cell">{num(j.input_tokens)}<div>{num(j.output_tokens)}</div></td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{credit(j.cost_micro)}<div className="text-xs font-normal text-muted">{dt(j.created_at)}</div></td>
                    </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} size={50} total={d?.total || 0} onPage={setPage} className="border-t border-line px-4 py-3" />
        </div>

        <aside className="grid gap-5 md:grid-cols-2 2xl:grid-cols-1 2xl:content-start">
          <Panel title="Theo model · 30 ngày" desc="Chi phí AI đã trừ của khách.">
            {!d ? <div className="skeleton h-20" /> : d.byModel.length === 0 ? <p className="text-sm text-muted">Chưa có job nào.</p> : (
              <div className="space-y-3">{d.byModel.map(m => <Bar key={m.model_id} label={m.label} value={m.cost_micro} max={d.byModel[0].cost_micro || 1} right={`${credit(m.cost_micro, 2)} cr · ${num(m.jobs)} job`} />)}</div>
            )}
          </Panel>
          <Panel title="Loại tài liệu · 30 ngày">
            {!d ? <div className="skeleton h-20" /> : d.byKind.length === 0 ? <p className="text-sm text-muted">Chưa có job nào.</p> : (
              <div className="space-y-3">{d.byKind.map(k => <Bar key={k.kind} label={KIND[k.kind] || k.kind} value={k.jobs} max={d.byKind[0].jobs} right={`${num(k.jobs)} job`} />)}</div>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

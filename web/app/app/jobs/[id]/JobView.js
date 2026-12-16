'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Markdown from '@/components/Markdown';
import { parseLive } from '@/components/liveText';
import { Spinner, IconDownload, IconFile, IconBack } from '@/components/Icons';
import { credit, num, dt, usd, STATUS, KIND, MODE_LABEL } from '@/components/format';

const isActive = (s) => s === 'queued' || s === 'running';
const LIVE_MS = 700;

/** "1:05" / "12 giây" */
function clock(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} giây`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return m < 60 ? `${m}:${String(s).padStart(2, '0')}` : `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
function about(sec) {
  if (sec < 45) return 'chưa đầy 1 phút';
  const m = Math.round(sec / 60);
  return m < 60 ? `khoảng ${m} phút` : `khoảng ${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
const utc = (s) => (s ? Date.parse(s.replace(' ', 'T') + 'Z') : null);

export default function JobView({ id }) {
  const [data, setData] = useState(null);     // job + units đầy đủ
  const [live, setLive] = useState(null);     // tiến độ + chữ đang trả về (hỏi liên tục)
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [picked, setPicked] = useState(null); // null = tự theo trang đang dịch
  const [acting, setActing] = useState(false);
  const [poll, setPoll] = useState(0);        // tăng để khởi động lại vòng cập nhật
  const [, tick] = useState(0);
  const [justDone, setJustDone] = useState(false);
  const offset = useRef(0);                   // giờ máy chủ − giờ máy người dùng
  const sawActive = useRef(false);
  const router = useRouter();

  const loadFull = useCallback(async () => {
    const r = await fetch(`/api/jobs/${id}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(d.error || 'Không tải được tài liệu'); return null; }
    if (d.now) offset.current = Date.parse(d.now) - Date.now();
    setData(d);
    return d;
  }, [id]);

  // Vòng cập nhật: hỏi /live liên tục; số trang xong hoặc trạng thái đổi thì tải lại đầy đủ.
  useEffect(() => {
    let alive = true, timer;
    let last = null;
    const step = async () => {
      if (!alive) return;
      if (!last) {
        const d = await loadFull();
        if (!d) return;
        last = d.job;
        if (!isActive(d.job.status)) { setLive(null); return; }
        sawActive.current = true;
      }
      try {
        const r = await fetch(`/api/jobs/${id}/live`, { cache: 'no-store' });
        if (r.ok) {
          const l = await r.json();
          offset.current = Date.parse(l.now) - Date.now();
          if (!alive) return;
          setLive(l);
          if (l.job.units_done !== last.units_done || l.job.status !== last.status) {
            const d = await loadFull();
            if (d) last = d.job;
            router.refresh(); // số dư trên thanh đầu trang giảm theo từng trang đã dịch
            if (d && !isActive(d.job.status)) {
              setLive(null);
              if (sawActive.current && d.job.status === 'done') setJustDone(true);
              return;
            }
          }
        }
      } catch { /* mạng chập chờn: thử lại lượt sau */ }
      timer = setTimeout(step, document.hidden ? 4000 : LIVE_MS);
    };
    step();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, loadFull, router, poll]);

  // Đồng hồ "đã chạy" nhảy mỗi giây khi đang dịch.
  const running = data && isActive((live?.job || data.job).status);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  async function act(action) {
    setActing(true); setMsg('');
    const r = await fetch(`/api/jobs/${id}/${action}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setMsg(d.error || 'Có lỗi xảy ra');
    setActing(false);
    setJustDone(false);
    setPoll(p => p + 1);
  }

  if (err) return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">{err}</main>;
  if (!data) return <PageSkeleton />;

  const job = { ...data.job, ...(live?.job || {}) };
  const liveByIdx = new Map((live?.running || []).map(u => [u.idx, u]));
  const units = data.units.map(u => (liveByIdx.has(u.idx) ? { ...u, status: 'running', ...liveByIdx.get(u.idx) } : u));
  const [label, cls] = STATUS[job.status] || [job.status, ''];
  const active = isActive(job.status);
  const pct = job.units_total ? Math.round((job.units_done / job.units_total) * 100) : 0;
  const hasOutput = !active && units.some(u => u.status === 'done');
  const unitName = job.kind === 'pdf' ? 'Trang' : 'Phần';
  const runningUnits = units.filter(u => u.status === 'running');

  // Trang đang xem: người dùng chọn, hoặc tự theo trang đang dịch / trang vừa xong.
  const autoIdx = runningUnits[0]?.idx
    ?? [...units].reverse().find(u => u.status === 'done' && active)?.idx
    ?? units[0]?.idx;
  const shownIdx = picked ?? autoIdx;
  const shown = units.find(u => u.idx === shownIdx);

  const now = Date.now() + offset.current;
  const started = utc(job.started_at);
  const elapsed = started ? (now - started) / 1000 : 0;
  const eta = started && job.units_done > 0 ? (elapsed / job.units_done) * (job.units_total - job.units_done) : null;

  const first = runningUnits[0];
  const headline = job.status === 'queued' ? 'Đang xếp hàng, sắp bắt đầu…'
    : !first ? 'Đang chuẩn bị…'
    : `${first.live_stage === 'extract' ? 'Đang đọc' : 'Đang dịch'} ${unitName.toLowerCase()} ${first.idx + 1}`
      + (runningUnits.length > 1 ? ` và ${runningUnits.length - 1} ${unitName.toLowerCase()} khác` : '');

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-10">
      <Link href="/app" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
        <IconBack width={16} height={16} /> Dịch tài liệu khác
      </Link>

      <div className="card mt-2 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-lg font-bold sm:text-xl">{job.file_name}</h1>
            <p className="mt-1 text-sm text-muted">
              {KIND[job.kind]} · {job.source_lang === 'auto' ? 'Tự nhận diện' : job.source_lang} → {job.target_lang} · {MODE_LABEL[job.mode]}
              <span className="hidden sm:inline"> · {job.model_id}</span>
            </p>
          </div>
          <span className={`badge shrink-0 gap-1.5 px-3 py-1 text-sm ${cls}`}>
            {active && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden="true" />}
            {label}
          </span>
        </div>

        {active && (
          <div className="fade-up mt-5 flex items-center gap-4 rounded-xl bg-accent/5 p-4">
            <ScanningDoc />
            <div className="min-w-0 flex-1">
              <p className="font-semibold" aria-live="polite">{headline}</p>
              <p className="mt-0.5 text-sm text-muted">
                {started ? <>Đã chạy {clock(elapsed)}</> : 'Sẽ bắt đầu trong giây lát'}
                {eta !== null && <> · còn {about(eta)}</>}
              </p>
            </div>
          </div>
        )}

        {justDone && job.status === 'done' && (
          <div className="pop-in mt-5 flex items-center gap-4 rounded-xl bg-emerald-50 p-4 text-emerald-900" role="status">
            <svg viewBox="0 0 24 24" className="h-10 w-10 shrink-0 rounded-full bg-emerald-500 p-2 text-white" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path className="check-draw" d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <div>
              <p className="font-semibold">Dịch xong {job.units_total} {unitName.toLowerCase()}!</p>
              <p className="text-sm">Đã trừ {credit(job.cost_micro)} credit. Tải bản dịch ở bên dưới.</p>
            </div>
          </div>
        )}

        <div className="mt-5">
          <div className="flex justify-between text-sm">
            <span>{job.units_done}/{job.units_total} {unitName.toLowerCase()}</span>
            <span className="font-semibold tabular-nums">{pct}%</span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-paper" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Tiến độ dịch">
            {active && job.units_done === 0
              ? <div className="progress-indeterminate h-full" />
              : <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${active ? 'progress-active bg-accent' : job.status === 'done' ? 'bg-emerald-500' : 'bg-ink'}`} style={{ width: `${pct}%` }} />}
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
          <Stat label="Token vào" value={num(job.input_tokens)} />
          <Stat label="Token ra" value={num(job.output_tokens)} />
          <Stat label="Đã trừ" value={`${credit(job.cost_micro)} credit`} accent />
          <Stat label="Ước tính ban đầu" value={`~${credit(job.estimate_micro)}`} muted />
        </dl>
        <p className="mt-2 text-xs text-muted">Đơn giá chốt lúc tạo: vào {usd(job.input_price_per_m)}, ra {usd(job.output_price_per_m)} / 1M token · Tạo lúc {dt(job.created_at)}</p>

        {job.error && <p className={`mt-4 rounded-lg p-3 text-sm ${job.status === 'done' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'}`}>{job.error}</p>}
        {msg && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{msg}</p>}

        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-5 sm:flex-row sm:flex-wrap sm:gap-3">
          {hasOutput && (
            <>
              <a href={`/api/jobs/${job.id}/download?format=docx`} className={`btn-accent ${justDone ? 'ring-4 ring-accent/25' : ''}`}><IconDownload width={18} height={18} /> Tải file Word (.docx)</a>
              <a href={`/api/jobs/${job.id}/download?format=md`} className="btn-ghost"><IconFile width={18} height={18} /> Tải Markdown</a>
            </>
          )}
          {active && (
            <button onClick={() => act('cancel')} disabled={acting || job.cancel_requested} className="btn-ghost">
              {!!(acting || job.cancel_requested) && <Spinner />} {job.cancel_requested ? 'Đang dừng…' : 'Huỷ'}
            </button>
          )}
          {['out_of_credit', 'cancelled', 'failed'].includes(job.status) && units.some(u => u.status !== 'done') && (
            <button onClick={() => act('resume')} disabled={acting} className="btn-primary">{acting && <Spinner />} Dịch tiếp phần còn lại</button>
          )}
          {job.status === 'out_of_credit' && <Link href="/app/billing" className="btn-ghost">Nạp credit</Link>}
        </div>
      </div>

      <div className="card mt-6 overflow-hidden md:grid md:grid-cols-[170px_1fr]">
        {/* Điện thoại: hàng ngang vuốt được. Máy tính: cột dọc. */}
        <ul className="flex gap-2 overflow-x-auto border-b border-line p-3 md:block md:max-h-[640px] md:space-y-0.5 md:overflow-y-auto md:border-r md:border-b-0 md:p-2" aria-label={`Danh sách ${unitName.toLowerCase()}`}>
          {units.map(u => {
            const on = u.idx === shownIdx;
            return (
              <li key={u.idx} className="shrink-0">
                <button onClick={() => setPicked(u.idx)} aria-current={on ? 'true' : undefined}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm transition-colors ${on ? 'bg-accent/10 font-semibold text-accent-dark' : 'hover:bg-paper'}`}>
                  <span className="whitespace-nowrap">{unitName} {u.idx + 1}</span>
                  <UnitIcon status={u.status} />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="min-h-64 p-5 sm:p-6">
          {shown && (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="font-medium text-ink">{unitName} {shown.idx + 1}</span>
                {shown.status === 'done' && <span>{num(shown.input_tokens)} vào · {num(shown.output_tokens)} ra · {credit(shown.cost_micro)} credit</span>}
                {picked !== null && active && (
                  <button onClick={() => setPicked(null)} className="text-accent-dark underline">Theo dõi trang đang dịch</button>
                )}
              </div>
              {shown.status === 'done' && <div className="fade-up"><UnitPreview unit={shown} mode={job.mode} target={job.target_lang} /></div>}
              {shown.status === 'failed' && <p className="text-sm text-red-700">Lỗi: {shown.error} (không tính tiền)</p>}
              {shown.status === 'running' && <LivePreview unit={shown} mode={job.mode} target={job.target_lang} />}
              {shown.status === 'pending' && (
                <div>
                  <p className="mb-3 text-sm text-muted">{active ? 'Đang chờ tới lượt…' : 'Chưa dịch.'}</p>
                  {active && <SkeletonLines n={4} faint />}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function Stat({ label, value, accent, muted }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className={`text-base font-semibold tabular-nums sm:text-lg ${accent ? 'text-accent-dark' : muted ? 'text-muted' : ''}`}>{value}</dd>
    </div>
  );
}

function UnitIcon({ status }) {
  if (status === 'running') return <Spinner className="h-4 w-4 text-accent" />;
  if (status === 'done') {
    return (
      <svg viewBox="0 0 24 24" className="pop-in h-4 w-4 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-label="xong">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    );
  }
  if (status === 'failed') return <span className="text-xs font-bold text-red-600" aria-label="lỗi">✕</span>;
  return <span className="h-2 w-2 rounded-full bg-line" aria-label="chưa dịch" />;
}

/** Biểu tượng tài liệu có tia quét chạy lên xuống: "đang đọc/dịch". */
function ScanningDoc() {
  return (
    <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-md border-2 border-accent/40 bg-white" aria-hidden="true">
      <div className="space-y-1.5 p-1.5 pt-2">
        <div className="h-1 w-full rounded bg-accent/25" />
        <div className="h-1 w-4/5 rounded bg-accent/25" />
        <div className="h-1 w-full rounded bg-accent/25" />
        <div className="h-1 w-3/5 rounded bg-accent/25" />
        <div className="h-1 w-4/5 rounded bg-accent/25" />
      </div>
      <div className="scan-line absolute inset-x-0 top-2 h-0.5 bg-accent shadow-[0_0_8px_2px_rgb(14_159_154/0.5)]" />
    </div>
  );
}

function SkeletonLines({ n = 5, faint }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-full', 'w-2/3', 'w-5/6'];
  return (
    <div className={`space-y-2.5 ${faint ? 'opacity-50' : ''}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <div key={i} className={`skeleton h-3 ${widths[i % widths.length]}`} />)}
    </div>
  );
}

function PageSkeleton() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10" aria-busy="true" aria-label="Đang tải">
      <div className="card p-6"><div className="skeleton h-6 w-1/2" /><div className="mt-3"><SkeletonLines n={3} /></div></div>
      <div className="card mt-6 p-6"><SkeletonLines n={6} /></div>
    </main>
  );
}

/** Chữ AI đang trả về: hiện dần từng câu, con trỏ nhấp nháy ở cuối. */
function LivePreview({ unit, mode, target }) {
  const box = useRef(null);
  const stage = unit.live_stage;
  const parsed = parseLive(unit.live_text, stage);
  const empty = parsed.sections ? parsed.sections.length === 0 : !parsed.text;

  // Đang ở cuối khung thì cuộn theo chữ mới (chỉ khung có thanh cuộn riêng trên máy tính).
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  });

  return (
    <div aria-busy="true">
      <p className="mb-3 flex items-center gap-2 text-sm font-medium text-accent-dark">
        <Spinner />
        {stage === 'extract' ? 'AI đang đọc nội dung trang…' : stage === 'translate' ? 'AI đang dịch…' : 'Đang bắt đầu…'}
      </p>
      {empty ? <SkeletonLines /> : (
        <div ref={box} className="md:max-h-[560px] md:overflow-y-auto">
          {stage === 'extract' && <Markdown text={parsed.text} className="doc-live text-muted" />}
          {stage !== 'extract' && parsed.text !== undefined && <Markdown text={parsed.text} className="doc-live" />}
          {parsed.sections && (
            mode === 'two-column'
              ? <TwoColumn sections={parsed.sections} target={target} live />
              : <Interleaved sections={parsed.sections} live />
          )}
        </div>
      )}
    </div>
  );
}

/** Xem trước một trang/đoạn theo đúng kiểu bản dịch đã chọn. */
function UnitPreview({ unit, mode, target }) {
  let sections = null;
  if (mode !== 'clean' && unit.sections_json) {
    try { sections = JSON.parse(unit.sections_json).filter(s => s.original?.trim() || s.translation?.trim()); } catch {}
  }
  if (!sections?.length) return <Markdown text={unit.markdown} />;
  return mode === 'two-column' ? <TwoColumn sections={sections} target={target} /> : <Interleaved sections={sections} />;
}

function TwoColumn({ sections, target, live }) {
  const lastIdx = sections.length - 1;
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div className="hidden grid-cols-2 bg-paper text-xs font-semibold uppercase tracking-wide text-muted sm:grid">
        <div className="px-4 py-2">Bản gốc</div><div className="border-l border-line px-4 py-2">{target}</div>
      </div>
      {sections.map((s, i) => (
        <div key={i} className="grid border-t border-line first:border-t-0 sm:grid-cols-2 sm:first:border-t">
          <div className="px-4 py-3"><Markdown text={s.original} /></div>
          {/* Điện thoại: bản dịch nằm dưới bản gốc. */}
          <div className="border-t border-dashed border-line bg-accent/5 px-4 py-3 sm:border-t-0 sm:border-l sm:border-solid">
            <Markdown text={s.translation} className={live && i === lastIdx && !s.done ? 'doc-live' : ''} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Interleaved({ sections, live }) {
  const lastIdx = sections.length - 1;
  return (
    <div className="space-y-4">
      {sections.map((s, i) => (
        <div key={i} className={live && i === lastIdx ? 'fade-up' : ''}>
          <Markdown text={s.original} />
          {(s.translation || (live && i === lastIdx)) && (
            <div className="mt-1.5 border-l-2 border-blue-300 pl-3 italic">
              <Markdown text={s.translation || ' '} className={`doc-translation ${live && i === lastIdx && !s.done ? 'doc-live' : ''}`} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Markdown from '@/components/Markdown';
import { parseLive } from '@/components/liveText';
import { Spinner, IconDownload, IconFile, IconBack } from '@/components/Icons';
import { getDoc, putDoc, deleteDoc, askPersist, saveBlob } from '@/components/localDocs';
import { credit, num, dt, usd, parseUtc, STATUS, KIND, MODE_LABEL } from '@/components/format';

const isActive = (s) => s === 'queued' || s === 'running';
const LIVE_MS = 700;
const REFRESH_MS = 10_000; // làm mới số dư trên thanh đầu trang tối đa 10 giây/lần khi đang dịch
const FATAL = [401, 403, 404]; // lỗi không tự hết: dừng hỏi lại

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
const utc = (s) => { const t = parseUtc(s); return Number.isNaN(t) ? null : t; };

export default function JobView({ id }) {
  const [data, setData] = useState(null);     // job + units đầy đủ
  const [live, setLive] = useState(null);     // tiến độ + chữ đang trả về (hỏi liên tục)
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [picked, setPicked] = useState(null); // null = tự theo trang đang dịch
  const contentTop = useRef(null);
  // Chọn trang ở danh sách (đang dính theo khi cuộn): nếu đầu nội dung đã trôi lên khỏi màn hình thì cuộn về đó.
  const pickUnit = (idx) => {
    setPicked(idx);
    const el = contentTop.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [acting, setActing] = useState(false);
  const [poll, setPoll] = useState(0);        // tăng để khởi động lại vòng cập nhật
  const [justDone, setJustDone] = useState(false);
  const [local, setLocal] = useState(undefined); // bản dịch trong IndexedDB: undefined = chưa kiểm tra, null = không có
  const [saving, setSaving] = useState(false);
  const [storeErr, setStoreErr] = useState('');
  const [notPersisted, setNotPersisted] = useState(false); // trình duyệt từ chối lưu bền
  const offset = useRef(0);                   // giờ máy chủ − giờ máy người dùng
  const sawActive = useRef(false);
  const syncSeq = useRef(0);                  // tăng mỗi lần lưu/xoá: lần lưu cũ hơn không được ghi đè state
  const lastRefresh = useRef(0);
  const router = useRouter();

  const loadFull = useCallback(async () => {
    const r = await fetch(`/api/jobs/${id}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (FATAL.includes(r.status)) { setErr(d.error || 'Không tải được tài liệu'); return null; }
      throw new Error(d.error || 'Không tải được tài liệu'); // lỗi tạm thời: vòng cập nhật thử lại
    }
    if (d.now) offset.current = Date.parse(d.now) - Date.now();
    setErr('');
    setData(d);
    return d;
  }, [id]);

  /**
   * Job đã dừng: lấy bản dịch từ IndexedDB; chưa có thì tải từ máy chủ về lưu.
   * Job xong và đã lưu được thì báo máy chủ xoá bản của nó.
   */
  const syncLocal = useCallback(async (d) => {
    if (!d?.is_owner || isActive(d.job.status)) return;
    const seq = ++syncSeq.current;
    const current = () => seq === syncSeq.current;
    const uid = d.viewer_id, j = d.job;
    const purged = !!j.content_purged_at;
    const markPurged = () => setData(prev => (prev ? { ...prev, job: { ...prev.job, content_purged_at: prev.job.content_purged_at || 'now' } } : prev));
    // Lỗi khi báo xoá không ảnh hưởng bản đã lưu: lần mở sau sẽ thử lại.
    const purgeServer = async () => {
      try {
        const r = await fetch(`/api/jobs/${j.id}/purge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'saved' }) });
        const res = await r.json().catch(() => ({}));
        if (r.ok && res.purged && current()) markPurged();
      } catch { /* mạng lỗi: bản trên máy chủ tự hết hạn hoặc được xoá ở lần mở sau */ }
    };
    let doc = null;
    try {
      const have = await getDoc(uid, j.id);
      // Có bản lưu và không có gì mới hơn trên máy chủ (VD vừa "Dịch tiếp" thêm trang) thì dùng luôn.
      if (have && (purged || have.units_done >= j.units_done)) {
        doc = have;
      } else if (purged || !d.units.some(u => u.status === 'done')) {
        if (current()) setLocal(have || null);
        return;
      } else {
        if (current()) { setSaving(true); setStoreErr(''); }
        const [docx, md] = await Promise.all(['docx', 'md'].map(async (f) => {
          const r = await fetch(`/api/jobs/${j.id}/download?format=${f}`, { cache: 'no-store' });
          // Trang HTML (VD bị chuyển hướng sang đăng nhập) hoặc file rỗng không phải bản dịch: không lưu, không xoá máy chủ.
          if (!r.ok || r.redirected || /text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('Không tải được bản dịch từ máy chủ.');
          const b = await r.blob();
          if (!b.size) throw new Error('Không tải được bản dịch từ máy chủ.');
          return b;
        }));
        const fresh = {
          id: j.id, file_name: j.file_name, kind: j.kind, mode: j.mode, target_lang: j.target_lang,
          units_done: j.units_done, units_total: j.units_total, saved_at: new Date().toISOString(),
          units: d.units.map(({ idx, status, markdown, sections_json, input_tokens, output_tokens, cost_micro, error }) =>
            ({ idx, status, markdown, sections_json, input_tokens, output_tokens, cost_micro, error })),
          docx, md,
        };
        // Tab khác có thể vừa lưu bản đủ hơn: không ghi đè bằng bản ít trang hơn.
        const other = await getDoc(uid, j.id);
        if (other && other.units_done > fresh.units_done) doc = other;
        else { await putDoc(uid, fresh); doc = fresh; }
        askPersist().then(ok => { if (ok === false && current()) setNotPersisted(true); });
      }
    } catch (e) {
      // Tab khác có thể đã lưu xong rồi máy chủ xoá bản gốc: dùng bản trong trình duyệt nếu đủ.
      const other = await getDoc(uid, j.id).catch(() => null);
      if (other && other.units_done >= j.units_done) doc = other;
      else {
        if (current()) {
          setStoreErr(`${e.message || e} Bản dịch vẫn còn trên máy chủ tới khi hết hạn, hãy tải file về máy.`);
          setLocal(other || null);
        }
        return;
      }
    } finally {
      if (current()) setSaving(false);
    }
    if (!current()) return;
    setLocal(doc);
    // Chỉ báo máy chủ xoá khi bản vừa lưu có đủ mọi trang máy chủ đang giữ.
    if (!purged && j.status === 'done' && doc.units_done >= j.units_done) await purgeServer();
  }, []);

  async function removeLocal() {
    if (!confirm('Xoá bản dịch này khỏi trình duyệt? Máy chủ cũng không giữ bản nào, xoá rồi không lấy lại được.')) return;
    setMsg('');
    try {
      // Xoá trên máy chủ trước: lỗi thì giữ nguyên bản trong trình duyệt để người dùng thử lại.
      const r = await fetch(`/api/jobs/${data.job.id}/purge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'delete' }) });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(res.error || 'Không xoá được bản trên máy chủ, vui lòng thử lại.');
      syncSeq.current++; // lần lưu đang chạy (nếu có) không được đặt lại bản vừa xoá
      await deleteDoc(data.viewer_id, data.job.id);
      setLocal(null);
      setData(prev => ({
        ...prev,
        units: prev.units.map(u => ({ ...u, markdown: null, sections_json: null })),
        job: { ...prev.job, content_purged_at: prev.job.content_purged_at || 'now' },
      }));
    } catch (e) { setMsg(e.message || 'Không xoá được'); }
  }

  // Vòng cập nhật: hỏi /live liên tục; số trang xong hoặc trạng thái đổi thì tải lại đầy đủ.
  useEffect(() => {
    let alive = true, timer;
    let last = null, fails = 0;
    // Số dư trên thanh đầu trang giảm theo từng trang đã dịch: làm mới thưa thôi, xong thì làm mới ngay.
    const refreshBalance = (force) => {
      if (!force && Date.now() - lastRefresh.current < REFRESH_MS) return;
      lastRefresh.current = Date.now();
      router.refresh();
    };
    const step = async () => {
      if (!alive) return;
      try {
        if (!last) {
          const d = await loadFull();
          if (!alive || !d) return;
          last = d.job;
          if (!isActive(d.job.status)) { setLive(null); syncLocal(d); return; }
          sawActive.current = true;
        }
        const r = await fetch(`/api/jobs/${id}/live`, { cache: 'no-store' });
        if (!alive) return;
        if (FATAL.includes(r.status)) {
          const e = await r.json().catch(() => ({}));
          setErr(e.error || 'Không tải được tài liệu');
          return;
        }
        if (r.ok) {
          const l = await r.json();
          if (!alive) return;
          if (l.now) offset.current = Date.parse(l.now) - Date.now();
          setLive(l);
          if (l.job.units_done !== last.units_done || l.job.status !== last.status) {
            const d = await loadFull();
            if (!alive || !d) return;
            last = d.job;
            const done = !isActive(d.job.status);
            refreshBalance(done);
            if (done) {
              setLive(null);
              if (sawActive.current && d.job.status === 'done') setJustDone(true);
              syncLocal(d);
              return;
            }
          }
        }
        fails = 0;
      } catch { fails++; /* mạng chập chờn: thử lại, giãn dần */ }
      if (!alive) return;
      timer = setTimeout(step, document.hidden ? 4000 : fails ? Math.min(15_000, LIVE_MS * 2 ** fails) : LIVE_MS);
    };
    step();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, loadFull, router, poll, syncLocal]);

  async function act(action) {
    setActing(true); setMsg('');
    try {
      const r = await fetch(`/api/jobs/${id}/${action}`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg(d.error || 'Có lỗi xảy ra');
    } catch {
      setMsg('Mất kết nối, vui lòng thử lại.');
    } finally {
      setActing(false);
      setJustDone(false);
      setPoll(p => p + 1); // đọc lại trạng thái thật của job
    }
  }

  if (err) return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">{err}</main>;
  if (!data) return <PageSkeleton />;

  const job = { ...data.job, ...(live?.job || {}) };
  const liveByIdx = new Map((live?.running || []).map(u => [u.idx, u]));
  // Job đã dừng và có bản trong trình duyệt: xem từ đó (máy chủ có thể đã xoá).
  const baseUnits = !isActive((live?.job || data.job).status) && local ? local.units : data.units;
  const units = baseUnits.map(u => (liveByIdx.has(u.idx) ? { ...u, status: 'running', ...liveByIdx.get(u.idx) } : u));
  const [label, cls] = STATUS[job.status] || [job.status, ''];
  const active = isActive(job.status);
  const pct = job.units_total ? Math.round((job.units_done / job.units_total) * 100) : 0;
  const purged = !!job.content_purged_at;
  const hasOutput = !active && units.some(u => u.status === 'done') && (!!local || !purged);
  const fileBase = `${(job.file_name || 'ban-dich').replace(/\.[^.]+$/, '').slice(0, 80)} - ${job.target_lang}`;
  const unitName = job.kind === 'pdf' ? 'Trang' : 'Phần';
  const runningUnits = units.filter(u => u.status === 'running');

  // Trang đang xem: người dùng chọn, hoặc tự theo trang đang dịch / trang vừa xong.
  const autoIdx = runningUnits[0]?.idx
    ?? [...units].reverse().find(u => u.status === 'done' && active)?.idx
    ?? units[0]?.idx;
  const shownIdx = picked ?? autoIdx;
  const shown = units.find(u => u.idx === shownIdx);

  const first = runningUnits[0];
  const headline = job.status === 'queued' ? 'Đang xếp hàng, sắp bắt đầu…'
    : !first ? 'Đang chuẩn bị…'
    : `${first.live_stage === 'extract' ? 'Đang đọc' : 'Đang dịch'} ${unitName.toLowerCase()} ${first.idx + 1}`
      + (runningUnits.length > 1 ? ` và ${runningUnits.length - 1} ${unitName.toLowerCase()} khác` : '');

  return (
    <main className="wrap py-4 sm:py-8">
      <Link href="/app" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
        <IconBack width={16} height={16} /> Dịch tài liệu khác
      </Link>

      <div className="card mt-2 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="line-clamp-2 text-lg font-bold [overflow-wrap:anywhere] sm:text-xl" title={job.file_name}>{job.file_name}</h1>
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
                <RunTime startedAt={job.started_at} offset={offset} done={job.units_done} total={job.units_total} />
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
              {local ? (
                <>
                  <button onClick={() => saveBlob(local.docx, `${fileBase}.docx`)} className={`btn-accent ${justDone ? 'ring-4 ring-accent/25' : ''}`}><IconDownload width={18} height={18} /> Tải file Word (.docx)</button>
                  <button onClick={() => saveBlob(local.md, `${fileBase}.md`)} className="btn-ghost"><IconFile width={18} height={18} /> Tải Markdown</button>
                </>
              ) : (
                <>
                  <a href={`/api/jobs/${job.id}/download?format=docx`} className={`btn-accent ${justDone ? 'ring-4 ring-accent/25' : ''}`}><IconDownload width={18} height={18} /> Tải file Word (.docx)</a>
                  <a href={`/api/jobs/${job.id}/download?format=md`} className="btn-ghost"><IconFile width={18} height={18} /> Tải Markdown</a>
                </>
              )}
            </>
          )}
          {active && (
            <button onClick={() => act('cancel')} disabled={acting || job.cancel_requested} className="btn-ghost">
              {!!(acting || job.cancel_requested) && <Spinner />} {job.cancel_requested ? 'Đang dừng…' : 'Huỷ'}
            </button>
          )}
          {local && data.is_owner && !saving && (
            <button onClick={removeLocal} className="btn-ghost text-red-700 sm:ml-auto">Xoá bản dịch</button>
          )}
          {!purged && ['out_of_credit', 'cancelled', 'failed'].includes(job.status) && units.some(u => u.status !== 'done') && (
            <button onClick={() => act('resume')} disabled={acting || saving} className="btn-primary">{acting && <Spinner />} Dịch tiếp phần còn lại</button>
          )}
          {!purged && job.status === 'failed' && units.length > 0 && units.every(u => u.status === 'done') && (
            <button onClick={() => act('resume')} disabled={acting || saving} className="btn-primary">{acting && <Spinner />} Tạo lại file</button>
          )}
          {job.status === 'out_of_credit' && !purged && data.is_owner && <Link href="/app/billing" className="btn-ghost">Nạp credit</Link>}
        </div>
        <StorageNote active={active} saving={saving} local={local} purged={purged} isOwner={data.is_owner} err={storeErr} status={job.status}
          unitsDone={job.units_done} unitName={unitName} notPersisted={notPersisted} />
      </div>

      {/* overflow-clip (không phải hidden) để cột danh sách sticky được: hidden tạo khung cuộn riêng làm sticky mất tác dụng. */}
      <div className="card mt-6 overflow-clip md:grid md:grid-cols-[170px_1fr]">
        {/* Điện thoại: hàng ngang vuốt được. Máy tính: cột dọc, dính theo khi cuộn xuống. */}
        <div className="border-b border-line md:border-r md:border-b-0">
        <ul className="flex gap-2 overflow-x-auto p-3 md:sticky md:top-[4.5rem] md:block md:max-h-[calc(100vh-5.5rem)] md:space-y-0.5 md:overflow-y-auto md:p-2" aria-label={`Danh sách ${unitName.toLowerCase()}`}>
          {units.map(u => {
            const on = u.idx === shownIdx;
            return (
              <li key={u.idx} className="shrink-0">
                <button onClick={() => pickUnit(u.idx)} aria-current={on ? 'true' : undefined}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm transition-colors ${on ? 'bg-accent/10 font-semibold text-accent-dark' : 'hover:bg-paper'}`}>
                  <span className="whitespace-nowrap">{unitName} {u.idx + 1}</span>
                  <UnitIcon status={u.status} />
                </button>
              </li>
            );
          })}
        </ul>
        </div>
        <div ref={contentTop} className="min-h-64 min-w-0 scroll-mt-20 p-3 sm:p-6">
          {shown && (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="font-medium text-ink">{unitName} {shown.idx + 1}</span>
                {shown.status === 'done' && <span>{num(shown.input_tokens)} vào · {num(shown.output_tokens)} ra · {credit(shown.cost_micro)} credit</span>}
                {picked !== null && active && (
                  <button onClick={() => setPicked(null)} className="text-accent-dark underline">Theo dõi {unitName.toLowerCase()} đang dịch</button>
                )}
              </div>
              {shown.status === 'done' && (purged && !local
                ? <p className="text-sm text-muted">Nội dung không còn trên máy chủ.</p>
                : <div className="fade-up"><UnitPreview unit={shown} mode={job.mode} target={job.target_lang} /></div>)}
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

/** "Đã chạy 1:05 · còn khoảng 3 phút": tự nhảy mỗi giây, chỉ phần này vẽ lại. */
function RunTime({ startedAt, offset, done, total }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const started = utc(startedAt);
  if (!started) return 'Sẽ bắt đầu trong giây lát';
  const elapsed = Math.max(0, (Date.now() + offset.current - started) / 1000);
  const eta = elapsed > 0 && done > 0 && done < total ? (elapsed / done) * (total - done) : null;
  return <>Đã chạy {clock(elapsed)}{eta !== null && <> · còn {about(eta)}</>}</>;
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
    <main className="wrap py-10" aria-busy="true" aria-label="Đang tải">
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
          <div className="min-w-0 px-4 py-3"><Markdown text={s.original} /></div>
          {/* Điện thoại: bản dịch nằm dưới bản gốc. */}
          <div className="min-w-0 border-t border-dashed border-line bg-accent/5 px-4 py-3 sm:border-t-0 sm:border-l sm:border-solid">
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

/** Cho người dùng biết bản dịch đang nằm ở đâu. */
function StorageNote({ active, saving, local, purged, isOwner, err, status, unitsDone, unitName, notPersisted }) {
  if (active) return null;
  const box = 'mt-4 flex items-start gap-2 rounded-lg p-3 text-sm';
  if (saving) return <p className={`${box} bg-accent/5 text-accent-dark`}><Spinner className="mt-0.5 h-4 w-4" /> Đang lưu bản dịch vào trình duyệt…</p>;
  if (err) return <p className={`${box} bg-amber-50 text-amber-900`} role="alert">{err}</p>;
  if (local) {
    return (
      <p className={`${box} bg-paper text-muted`}>
        <svg className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        <span>
          Bản dịch đã lưu trên trình duyệt này, tách riêng theo tài khoản (người dùng chung máy và trình duyệt vẫn có thể đọc được).
          {purged ? ' Máy chủ không giữ bản sao nào.' : status === 'done' ? '' : ' Máy chủ giữ tạm phần đã dịch để bạn dịch tiếp, quá hạn sẽ xoá.'}
          {' '}Mở bằng trình duyệt hoặc máy khác sẽ không thấy.
          {purged && local.units_done < unitsDone && <b className="block pt-1 font-medium text-amber-800">Bản lưu ở đây chỉ có {local.units_done}/{unitsDone} {unitName.toLowerCase()}: phần còn lại được lưu ở trình duyệt khác.</b>}
          {notPersisted && <span className="block pt-1">Trình duyệt chưa cho lưu bền nên có thể tự dọn khi máy thiếu dung lượng: nên tải file về máy.</span>}
        </span>
      </p>
    );
  }
  if (purged) {
    return (
      <p className={`${box} bg-amber-50 text-amber-900`}>
        {isOwner
          ? 'Trình duyệt này không có bản dịch. Máy chủ không giữ tài liệu sau khi dịch xong: bản dịch chỉ nằm trên trình duyệt đã mở nó lần đầu, hoặc đã bị xoá.'
          : 'Nội dung tài liệu đã được xoá khỏi máy chủ.'}
      </p>
    );
  }
  return null;
}

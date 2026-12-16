'use client';
import { useEffect, useState, useCallback, useRef, useId } from 'react';
import Link from 'next/link';
import { credit, num, dt, STATUS, LEDGER_KIND } from '@/components/format';
import Pager from '@/components/Pager';

async function api(url, opts = {}) {
  const r = await fetch(url, {
    cache: 'no-store',
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  // Phản hồi không phải JSON (VD bị chuyển sang trang đăng nhập): không coi là thành công.
  const isJson = /application\/json/i.test(r.headers.get('content-type') || '');
  const d = (isJson ? await r.json().catch(() => null) : null) || {};
  if (!r.ok) throw new Error(d.error || `Lỗi ${r.status}`);
  if (!isJson || r.redirected) throw new Error('Máy chủ trả phản hồi lạ, có thể phiên đăng nhập đã hết. Hãy tải lại trang.');
  return d;
}

export default function AdminPanel() {
  const [tab, setTab] = useState('users');
  const tabs = [['users', 'Người dùng'], ['payments', 'Nạp tiền'], ['models', 'Model & giá'], ['jobs', 'Job dịch'], ['settings', 'Cài đặt']];
  return (
    <main className="wrap py-6 sm:py-10">
      <h1 className="text-2xl font-bold">Quản trị</h1>
      {/* Một dòng, không xuống chữ; màn hình hẹp thì vuốt ngang. */}
      <div className="-mx-3 mt-5 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        <div className="inline-flex rounded-lg border border-line bg-white p-1 text-sm" role="tablist">
          {tabs.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} role="tab" aria-selected={tab === k}
              className={`min-h-10 shrink-0 whitespace-nowrap rounded-md px-3.5 font-medium sm:px-4 ${tab === k ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="mt-6">
        {tab === 'users' && <Users />}
        {tab === 'payments' && <Payments />}
        {tab === 'models' && <Models />}
        {tab === 'jobs' && <Jobs />}
        {tab === 'settings' && <Settings />}
      </div>
    </main>
  );
}

function Users() {
  const [q, setQ] = useState('');
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(null);
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [q]); // tìm mới thì về trang 1
  const seq = useRef(0); // gõ nhanh: chỉ nhận kết quả của lần tìm mới nhất
  const load = useCallback(() => {
    const n = ++seq.current;
    return api(`/api/admin/users?q=${encodeURIComponent(q)}&page=${page}&size=50`)
      .then(r => { if (n === seq.current) setD(r); })
      .catch(e => { if (n === seq.current) alert(e.message); });
  }, [q, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  // Sau khi cộng/trừ: tải lại theo ô tìm và trang hiện tại, không theo hàm load cũ đã đóng gói tham số trước đó.
  const loadRef = useRef(load);
  loadRef.current = load;

  // Điện thoại/máy tính bảng: khung chi tiết nằm dưới cả bảng, chọn xong thì cuộn tới để thấy ngay.
  const detailRef = useRef(null);
  useEffect(() => {
    if (sel?.id == null || !detailRef.current) return;
    if (window.matchMedia('(max-width: 1023px)').matches) detailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [sel?.id]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] [&>*]:min-w-0">
      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <input className="input max-w-xs" type="search" aria-label="Tìm người dùng theo email hoặc tên" placeholder="Tìm email / tên…" value={q} onChange={e => setQ(e.target.value)} />
          {d && <span className="text-sm text-muted">{num(d.totals.users)} user · tồn {credit(d.totals.balance_micro, 2)} cr · đã tiêu {credit(d.totals.spent_micro, 2)} cr</span>}
        </div>
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Email</th><th className="px-4 py-2 text-right">Số dư</th><th className="px-4 py-2 text-right">Đã tiêu</th><th className="px-4 py-2 text-right">Job</th></tr>
          </thead>
          <tbody>
            {!d && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">Đang tải…</td></tr>}
            {d?.users.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">Không có người dùng nào.</td></tr>}
            {d?.users.map(u => (
              <tr key={u.id} onClick={() => setSel(u)} tabIndex={0} aria-selected={sel?.id === u.id}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(u); } }}
                className={`cursor-pointer focus-visible:outline-2 focus-visible:outline-accent border-t border-line hover:bg-paper ${sel?.id === u.id ? 'bg-accent/5' : ''}`}>
                <td className="px-4 py-2.5"><div className="font-medium">{u.email}{u.is_blocked ? <span className="badge ml-2 bg-red-50 text-red-700">khoá</span> : null}</div><div className="text-xs text-muted">{u.name} · {dt(u.created_at)}</div></td>
                <td className="px-4 py-2.5 text-right font-semibold">{credit(u.balance_micro)}</td>
                <td className="px-4 py-2.5 text-right text-muted">{credit(u.spent_micro)}</td>
                <td className="px-4 py-2.5 text-right">{u.jobs}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager page={page} size={50} total={d?.total || 0} onPage={setPage} className="border-t border-line px-4 py-3" />
      </div>
      <div ref={detailRef} className="scroll-mt-20">
        {sel ? <UserDetail key={sel.id} user={sel} onChange={(nu) => { loadRef.current(); setSel(prev => (prev?.id === nu.id ? { ...prev, ...nu } : prev)); }} /> : <div className="card p-6 text-sm text-muted">Chọn một người dùng để cộng/trừ credit.</div>}
      </div>
    </div>
  );
}

function UserDetail({ user, onChange }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [ledger, setLedger] = useState([]);
  const [busy, setBusy] = useState(false);
  const [ledgerErr, setLedgerErr] = useState('');
  const opRef = useRef(null);
  const [lpage, setLpage] = useState(1);
  const [ltotal, setLtotal] = useState(0);
  const [lloaded, setLloaded] = useState(false);
  const lseq = useRef(0); // chuyển trang sổ cái nhanh: chỉ nhận phản hồi mới nhất
  const loadLedger = useCallback(() => {
    const n = ++lseq.current;
    return api(`/api/admin/users/${user.id}?page=${lpage}&size=20`)
      .then(d => { if (n === lseq.current) { setLedger(d.ledger || []); setLtotal(d.total || 0); setLedgerErr(''); setLloaded(true); } })
      .catch(e => { if (n === lseq.current) setLedgerErr(e.message); });
  }, [user.id, lpage]);
  useEffect(() => { loadLedger(); }, [loadLedger]);

  async function adjust(sign) {
    const v = Number(String(amount).trim().replace(',', '.'));
    if (!Number.isFinite(v) || !(v > 0)) return alert('Nhập số credit > 0');
    if (!confirm(`${sign > 0 ? 'Cộng' : 'Trừ'} ${v} credit cho ${user.email}?`)) return;
    // Cùng một thao tác (lỗi mạng rồi bấm lại) giữ nguyên mã: máy chủ không cộng/trừ hai lần.
    const key = `${user.id}|${sign * v}|${note}`;
    if (!opRef.current || opRef.current.key !== key) {
      opRef.current = { key, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
    }
    setBusy(true);
    try {
      const r = await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action: 'adjust', credit: sign * v, note, opId: opRef.current.id } });
      opRef.current = null;
      setAmount(''); setNote('');
      onChange({ id: user.id, balance_micro: r.balance_micro });
      // Dòng vừa tạo nằm ở trang 1 của sổ cái.
      if (lpage !== 1) setLpage(1); else loadLedger();
    } catch (e) { alert(e.message); }
    setBusy(false);
  }

  async function toggleBlock() {
    const action = user.is_blocked ? 'unblock' : 'block';
    if (!confirm(`${action === 'block' ? 'Khoá' : 'Mở khoá'} ${user.email}?`)) return;
    setBusy(true);
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action } });
      onChange({ id: user.id, is_blocked: action === 'block' ? 1 : 0 }); // chỉ đổi khi máy chủ đã nhận
    } catch (e) { alert(e.message); }
    setBusy(false);
  }

  return (
    <div className="card h-fit p-5">
      <div className="font-semibold">{user.email}</div>
      <div className="mt-1 text-3xl font-bold text-accent-dark">{credit(user.balance_micro)} <span className="text-sm font-normal text-muted">credit</span></div>
      <div className="mt-4 space-y-2">
        <input className="input" inputMode="decimal" aria-label="Số credit cộng hoặc trừ" placeholder="Số credit, VD 10" value={amount} onChange={e => setAmount(e.target.value)} />
        <input className="input" aria-label="Ghi chú giao dịch" placeholder="Ghi chú, VD CK 260.000đ ngày 16/12" value={note} onChange={e => setNote(e.target.value)} />
        <div className="flex gap-2">
          <button disabled={busy} onClick={() => adjust(1)} className="btn-accent flex-1">+ Cộng</button>
          <button disabled={busy} onClick={() => adjust(-1)} className="btn-ghost flex-1">− Trừ</button>
        </div>
        <button disabled={busy} onClick={toggleBlock} className="w-full text-xs text-muted underline">{user.is_blocked ? 'Mở khoá tài khoản' : 'Khoá tài khoản'}</button>
      </div>
      <h3 className="mt-6 text-sm font-semibold">Sổ cái</h3>
      {ledgerErr && <p className="mt-2 text-xs text-red-600">{ledgerErr} <button onClick={loadLedger} className="underline">Thử lại</button></p>}
      {!lloaded && !ledgerErr && <p className="mt-2 text-xs text-muted">Đang tải…</p>}
      {lloaded && ledger.length === 0 && <p className="mt-2 text-xs text-muted">Chưa có giao dịch.</p>}
      <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto text-xs">
        {ledger.map(l => (
          <li key={l.id} className="flex justify-between gap-2 py-2">
            {l.kind === 'charge' ? (
              <span className="min-w-0">
                <span className="font-medium">Phí dịch</span> <span className="text-muted">{dt(l.created_at)}</span>
                <Link href={`/app/jobs/${l.job_id}`} className="block truncate text-accent-dark underline">{l.file_name || `Job #${l.job_id}`}</Link>
                <div className="text-muted">
                  {l.units_charged}{l.units_total ? `/${l.units_total}` : ''} {l.job_kind === 'pdf' ? 'trang' : 'phần'} · {num(l.input_tokens)} token vào, {num(l.output_tokens)} token ra
                </div>
              </span>
            ) : (
              <span><span className="font-medium">{LEDGER_KIND[l.kind] || l.kind}</span> <span className="text-muted">{dt(l.created_at)}</span>{l.note && <div className="text-muted">{l.note}</div>}{l.created_by && <div className="text-muted">bởi {l.created_by}</div>}</span>
            )}
            <span className={`whitespace-nowrap font-semibold ${l.amount_micro < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{l.amount_micro > 0 ? '+' : ''}{credit(l.amount_micro)}</span>
          </li>
        ))}
      </ul>
      <Pager page={lpage} size={20} total={ltotal} onPage={setLpage} compact className="mt-2 border-t border-line pt-2" />
    </div>
  );
}

const EMPTY_MODEL = { id: '', label: '', description: '', input_price_per_m: 0, output_price_per_m: 0, vision: 1, enabled: 0, sort_order: 100 };

function Models() {
  const [models, setModels] = useState([]);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState('');
  const [loaded, setLoaded] = useState(false);
  // Một thao tác ghi tại một thời điểm: bấm đúp không gửi trùng, phản hồi cũ không đóng nhầm form vừa mở.
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/admin/models').then(d => { setModels(d.models); setLoaded(true); }).catch(e => setMsg(e.message)); }, []);

  async function save(m) {
    if (busy) return;
    setBusy(true);
    try { const d = await api('/api/admin/models', { method: 'POST', body: m }); setModels(d.models); setEdit(null); setMsg(''); }
    catch (e) { alert(e.message); }
    finally { setBusy(false); }
  }
  async function remove(id) {
    if (busy || !confirm(`Xoá ${id}?`)) return;
    setBusy(true);
    try { const d = await api(`/api/admin/models?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); setModels(d.models); }
    catch (e) { alert(e.message); }
    finally { setBusy(false); }
  }
  async function sync() {
    if (busy) return;
    setBusy(true);
    setMsg('Đang lấy danh sách model từ nhà cung cấp…');
    try {
      const d = await api('/api/admin/models/sync', { method: 'POST' });
      setModels(d.models);
      const unpriced = d.added - d.priced;
      setMsg(`Đã thêm ${d.added} model mới (tổng ${d.total} model chat).`
        + (unpriced > 0 ? ` ${unpriced} model chưa có giá: bấm Sửa, nhập giá rồi mới bật được.` : '')
        + keySummary(d.key));
    } catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setEdit({ ...EMPTY_MODEL, __new: true })} disabled={busy} className="btn-primary">+ Thêm model</button>
        <button type="button" onClick={sync} disabled={busy} className="btn-ghost">Lấy danh sách từ nhà cung cấp</button>
        <span className="text-sm text-muted">Giá = USD / 1 triệu token, đúng giá nhà cung cấp tính bạn. Model giá 0 không bật được.</span>
      </div>
      {msg && <p className="rounded-lg bg-paper p-3 text-sm [overflow-wrap:anywhere]">{msg}</p>}
      {edit && <ModelForm key={edit.__new ? '__new__' : edit.id} m={edit} busy={busy} onSave={save} onCancel={() => setEdit(null)} />}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Model</th><th className="px-4 py-2 text-right">Vào $/1M</th><th className="px-4 py-2 text-right">Ra $/1M</th><th className="px-4 py-2">Ảnh</th><th className="px-4 py-2">Trạng thái</th><th /></tr>
          </thead>
          <tbody>
            {!loaded && !msg && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">Đang tải…</td></tr>}
            {loaded && models.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">Chưa có model nào.</td></tr>}
            {models.map(m => (
              <tr key={m.id} className="border-t border-line">
                <td className="px-4 py-2.5"><div className="font-medium">{m.label}</div><div className="font-mono text-xs text-muted">{m.id}</div></td>
                <td className="px-4 py-2.5 text-right">{m.input_price_per_m}</td>
                <td className="px-4 py-2.5 text-right">{m.output_price_per_m}</td>
                <td className="px-4 py-2.5">{m.vision ? '✓' : '—'}</td>
                <td className="px-4 py-2.5">{m.enabled ? <span className="badge bg-emerald-50 text-emerald-700">Bật</span> : <span className="badge bg-slate-100 text-slate-600">Tắt</span>}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  <button type="button" onClick={() => setEdit({ ...m })} disabled={busy} className="text-accent-dark hover:underline disabled:opacity-50">Sửa</button>
                  <button type="button" onClick={() => remove(m.id)} disabled={busy} className="ml-3 text-muted hover:text-red-600 disabled:opacity-50">Xoá</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Thông tin khoá API từ nhà cung cấp (VD OpenRouter /key): chỉ hiện hạn mức và đã dùng, không in nguyên đối tượng. */
function keySummary(k) {
  const x = k?.data || k;
  if (!x || typeof x !== 'object') return '';
  const parts = [];
  const u = x.usage;
  if (u && typeof u === 'object') {
    // Gateway par.airender.vn: usage = { today: { usd, requests }, month: {...}, total: {...} }.
    if (u.today?.usd != null) parts.push(`hôm nay ${usdNum(u.today.usd)} (${Number(u.today.requests) || 0} lượt)`);
    if (u.month?.usd != null) parts.push(`tháng này ${usdNum(u.month.usd)}`);
  } else if (u != null) parts.push(`đã dùng ${usdNum(u)}`); // OpenRouter: usage là một số
  if (x.limit != null && typeof x.limit !== 'object') parts.push(`hạn mức ${usdNum(x.limit)}`);
  if (x.limit_remaining != null) parts.push(`còn ${usdNum(x.limit_remaining)}`);
  if (x.balance != null && typeof x.balance !== 'object') parts.push(`số dư ${usdNum(x.balance)}`);
  return parts.length ? ` Khoá API: ${parts.join(', ')}.` : '';
}
const usdNum = (n) => (Number.isFinite(Number(n)) ? '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '?');

function ModelForm({ m, busy, onSave, onCancel }) {
  const id = useId();
  const isNew = !!m.__new;
  const [f, setF] = useState(() => { const { __new, ...rest } = m; return rest; });
  const set = (k, transform = v => v) => e => setF(x => ({ ...x, [k]: transform(e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value) }));
  // Bàn phím điện thoại tiếng Việt gõ "0,15": đổi sang dấu chấm và kiểm tra trước khi gửi.
  const toNum = (v) => Number(String(v ?? '').trim().replace(',', '.'));
  function submit() {
    const input = toNum(f.input_price_per_m), output = toNum(f.output_price_per_m);
    if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return alert('Giá vào/ra phải là số ≥ 0, VD 0.15');
    const order = String(f.sort_order ?? '').trim();
    if (order !== '' && !/^\d+$/.test(order)) return alert('Thứ tự phải là số nguyên ≥ 0.');
    onSave({ ...f, input_price_per_m: input, output_price_per_m: output, sort_order: order });
  }
  const field = (k, label, props = {}) => (
    <div><label className="label" htmlFor={`${id}-${k}`}>{label}</label><input id={`${id}-${k}`} className="input" value={f[k] ?? ''} onChange={set(k)} {...props} /></div>
  );
  return (
    <div className="card grid gap-3 p-5 md:grid-cols-3 [&>*]:min-w-0">
      {field('id', 'Model ID', { className: 'input font-mono disabled:bg-paper disabled:text-muted', disabled: !isNew, placeholder: 'google/gemini-3.8-flash' })}
      {field('label', 'Tên hiển thị')}
      {field('description', 'Mô tả ngắn')}
      {field('input_price_per_m', 'Giá vào (USD / 1M token)', { inputMode: 'decimal' })}
      {field('output_price_per_m', 'Giá ra (USD / 1M token)', { inputMode: 'decimal' })}
      {field('sort_order', 'Thứ tự', { inputMode: 'numeric' })}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.vision} onChange={set('vision')} /> Đọc được ảnh (cần cho PDF/ảnh)</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.enabled} onChange={set('enabled')} /> Bật cho người dùng</label>
      <div className="flex justify-end gap-2"><button type="button" onClick={onCancel} className="btn-ghost">Huỷ</button><button type="button" onClick={submit} disabled={busy} className="btn-primary">Lưu</button></div>
    </div>
  );
}

function Jobs() {
  const [jobs, setJobs] = useState([]);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0); // bấm "Thử lại"
  useEffect(() => {
    let alive = true; // chuyển trang nhanh: bỏ phản hồi của trang cũ
    setErr('');
    api(`/api/admin/jobs?page=${page}&size=50`)
      .then(d => { if (alive) { setJobs(d.jobs); setTotal(d.total || 0); setLoaded(true); } })
      .catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [page, tick]);
  if (err) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err} <button type="button" onClick={() => setTick(t => t + 1)} className="font-medium underline">Thử lại</button></p>;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-paper text-left text-xs uppercase text-muted">
          <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Người dùng / file</th><th className="px-4 py-2">Model</th><th className="px-4 py-2">Tiến độ</th><th className="px-4 py-2 text-right">Token vào/ra</th><th className="px-4 py-2 text-right">Credit</th><th className="px-4 py-2">Trạng thái</th></tr>
        </thead>
        <tbody>
          {!loaded && <tr><td colSpan={7} className="px-4 py-8 text-center text-muted">Đang tải…</td></tr>}
          {loaded && jobs.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-muted">Chưa có job nào.</td></tr>}
          {jobs.map(j => (
            <tr key={j.id} className="border-t border-line align-top">
              <td className="px-4 py-2.5"><Link href={`/app/jobs/${j.id}`} className="text-accent-dark hover:underline">{j.id}</Link></td>
              <td className="px-4 py-2.5"><div className="font-medium">{j.email}</div><div className="line-clamp-1 text-xs text-muted">{j.file_name} · {dt(j.created_at)}</div>{j.error && <div className="text-xs text-red-600">{j.error}</div>}</td>
              <td className="px-4 py-2.5 font-mono text-xs">{j.model_id}</td>
              <td className="px-4 py-2.5">{j.units_done}/{j.units_total}</td>
              <td className="px-4 py-2.5 text-right">{num(j.input_tokens)} / {num(j.output_tokens)}</td>
              <td className="px-4 py-2.5 text-right font-semibold">{credit(j.cost_micro)}</td>
              <td className="px-4 py-2.5"><span className={`badge ${(STATUS[j.status] || [])[1]}`}>{(STATUS[j.status] || [j.status])[0]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager page={page} size={50} total={total} onPage={setPage} className="border-t border-line px-4 py-3" />
    </div>
  );
}

function Settings() {
  const id = useId();
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { api('/api/admin/settings').then(d => setS(d.settings)).catch(e => setErr(e.message)); }, []);
  if (err) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>;
  if (!s) return <p className="text-sm text-muted">Đang tải…</p>;
  const bonusCredit = Number(s.signup_bonus_micro) / 1e6;
  async function save(e) {
    e.preventDefault();
    if (saving) return;
    const f = new FormData(e.target);
    // Nhận cả "0,5" lẫn "0.5"; số nguyên thì bỏ dấu chấm/cách phân nhóm ("150.000").
    const dec = (k) => Number(String(f.get(k) ?? '').trim().replace(',', '.'));
    // Chỉ nhận số nguyên, cho phép phân nhóm 3 chữ số ("150.000", "150 000"); "1,5" hay "24.5" là lỗi, không thành 15/245.
    const int = (k) => {
      const t = String(f.get(k) ?? '').trim();
      return /^\d+$|^\d{1,3}(?:[.,\s]\d{3})+$/.test(t) ? Number(t.replace(/[\s.,]/g, '')) : NaN;
    };
    const bonus = dec('bonus');
    const body = {
      signup_bonus_micro: Math.round(bonus * 1e6),
      vnd_per_credit: int('vnd'), max_upload_mb: int('mb'), max_pdf_pages: int('pages'), topup_min_vnd: int('minvnd'), market_vnd_per_usd: int('market'), result_ttl_hours: int('ttl'),
    };
    const blank = [...f.values()].some(v => String(v).trim() === '');
    if (blank || Object.values(body).some(v => !Number.isFinite(v) || v < 0)) return alert('Có ô để trống hoặc không phải số hợp lệ.');
    setSaving(true);
    try {
      await api('/api/admin/settings', { method: 'POST', body });
      alert('Đã lưu');
    } catch (err) { alert(err.message); } finally { setSaving(false); }
  }
  const lbl = (k, text, title) => <label className="label" htmlFor={`${id}-${k}`} title={title}>{text}</label>;
  return (
    <form onSubmit={save} className="card grid max-w-2xl gap-4 p-6 sm:grid-cols-2">
      <div>{lbl('bonus', 'Credit tặng khi đăng ký')}<input id={`${id}-bonus`} name="bonus" className="input" defaultValue={bonusCredit} inputMode="decimal" /></div>
      <div>{lbl('vnd', 'Giá nạp (VNĐ / credit)')}<input id={`${id}-vnd`} name="vnd" className="input" defaultValue={s.vnd_per_credit} inputMode="numeric" /></div>
      <div>{lbl('market', 'Giá USD thị trường (VNĐ)')}<input id={`${id}-market`} name="market" className="input" defaultValue={s.market_vnd_per_usd} inputMode="numeric" aria-describedby={`${id}-market-d`} /><p id={`${id}-market-d`} className="mt-1 text-xs text-muted">Banner khuyến mại hiện giá gốc này gạch ngang; giá nạp thấp hơn thì banner mới hiện.</p></div>
      <div>{lbl('mb', 'Dung lượng file tối đa (MB)')}<input id={`${id}-mb`} name="mb" className="input" defaultValue={s.max_upload_mb} inputMode="numeric" /></div>
      <div>{lbl('minvnd', 'Nạp tối thiểu khi tạo QR (VNĐ)', 'Mức nhỏ nhất khi tạo mã QR. Khách chuyển ít hơn vẫn được cộng đúng số tiền.')}<input id={`${id}-minvnd`} name="minvnd" className="input" defaultValue={s.topup_min_vnd} inputMode="numeric" /></div>
      <div>{lbl('ttl', 'Giữ bản dịch chờ tải về (giờ)')}<input id={`${id}-ttl`} name="ttl" className="input" defaultValue={s.result_ttl_hours} inputMode="numeric" aria-describedby={`${id}-ttl-d`} /><p id={`${id}-ttl-d`} className="mt-1 text-xs text-muted">Quá hạn mà người dùng chưa mở lại thì máy chủ xoá bản dịch.</p></div>
      <div>{lbl('pages', 'Số trang PDF tối đa')}<input id={`${id}-pages`} name="pages" className="input" defaultValue={s.max_pdf_pages} inputMode="numeric" /></div>
      <div className="sm:col-span-2"><button className="btn-primary" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu cài đặt'}</button></div>
    </form>
  );
}

function Payments() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0); // tăng để tải lại trang đang xem (sau khi gán, hoặc bấm Thử lại)
  useEffect(() => {
    let alive = true; // chuyển trang trong lúc đang tải: bỏ phản hồi của trang cũ
    setErr('');
    api(`/api/admin/payments?page=${page}&size=50`)
      .then(r => { if (alive) setD(r); })
      .catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [page, tick]);
  const [busyId, setBusyId] = useState(null);
  async function assign(p) {
    if (busyId) return;
    const email = prompt(`Gán ${p.amount_vnd.toLocaleString('vi-VN')}đ ("${p.content}") cho email:`)?.trim();
    if (!email) return;
    setBusyId(p.id);
    try { await api('/api/admin/payments', { method: 'POST', body: { id: p.id, email } }); setTick(t => t + 1); } catch (e) { alert(e.message); }
    setBusyId(null);
  }
  if (!d) {
    return err
      ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err} <button type="button" onClick={() => setTick(t => t + 1)} className="font-medium underline">Thử lại</button></p>
      : <p className="text-sm text-muted">Đang tải…</p>;
  }
  const ST = { matched: ['Đã cộng', 'bg-emerald-50 text-emerald-700'], unmatched: ['Chưa khớp mã', 'bg-amber-50 text-amber-800'], ignored: ['Bỏ qua', 'bg-slate-100 text-slate-600'] };
  return (
    <div className="space-y-4">
      {err && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err} <button type="button" onClick={() => setTick(t => t + 1)} className="font-medium underline">Thử lại</button></p>}
      <p className="text-sm text-muted">Webhook SePay: <code className="rounded bg-white px-1.5 py-0.5 break-all">{d.webhook}</code> · Đã nhận {Number(d.totals?.vnd || 0).toLocaleString('vi-VN')}đ qua {d.totals?.n || 0} giao dịch.</p>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Thời gian</th><th className="px-4 py-2 text-right">Số tiền</th><th className="px-4 py-2">Nội dung</th><th className="px-4 py-2">Người dùng</th><th className="px-4 py-2">Trạng thái</th></tr>
          </thead>
          <tbody>
            {d.payments.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-muted">Chưa có giao dịch.</td></tr>}
            {d.payments.map(p => (
              <tr key={p.id} className="border-t border-line align-top">
                <td className="whitespace-nowrap px-4 py-2.5 text-muted">{p.transaction_at || dt(p.created_at)}<div className="text-xs">{p.gateway} · {p.reference}</div></td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold">{p.amount_vnd.toLocaleString('vi-VN')}đ</td>
                <td className="px-4 py-2.5 font-mono text-xs">{p.content}</td>
                <td className="px-4 py-2.5">{p.email ? <>{p.email}<div className="text-xs text-emerald-700">+{credit(p.credit_micro)} credit</div></> : '—'}{p.note && <div className="text-xs text-muted">{p.note}</div>}</td>
                <td className="px-4 py-2.5">
                  <span className={`badge ${(ST[p.status] || [])[1]}`}>{(ST[p.status] || [p.status])[0]}</span>
                  {/* "Bỏ qua" (sai tài khoản nhận, không phải tiền vào) không gán được: máy chủ cũng từ chối. */}
                  {p.status === 'unmatched' && <button onClick={() => assign(p)} disabled={!!busyId} className="ml-2 text-xs text-accent-dark underline disabled:opacity-50">{busyId === p.id ? 'Đang gán…' : 'Gán cho user'}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager page={page} size={50} total={d.total || 0} onPage={setPage} className="border-t border-line px-4 py-3" />
      </div>
    </div>
  );
}

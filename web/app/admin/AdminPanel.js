'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { credit, num, dt, STATUS, LEDGER_KIND } from '@/components/format';

async function api(url, opts = {}) {
  const r = await fetch(url, {
    cache: 'no-store',
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Lỗi ${r.status}`);
  return d;
}

export default function AdminPanel() {
  const [tab, setTab] = useState('users');
  const tabs = [['users', 'Người dùng'], ['payments', 'Nạp tiền'], ['models', 'Model & giá'], ['jobs', 'Job dịch'], ['settings', 'Cài đặt']];
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl font-bold">Quản trị</h1>
      <div className="mt-5 inline-flex rounded-lg border border-line bg-white p-1 text-sm">
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 font-medium ${tab === k ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>{l}</button>
        ))}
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
  const load = useCallback(() => api(`/api/admin/users?q=${encodeURIComponent(q)}`).then(setD).catch(e => alert(e.message)), [q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <input className="input max-w-xs" placeholder="Tìm email / tên…" value={q} onChange={e => setQ(e.target.value)} />
          {d && <span className="text-sm text-muted">{num(d.totals.users)} user · tồn {credit(d.totals.balance_micro, 2)} cr · đã tiêu {credit(d.totals.spent_micro, 2)} cr</span>}
        </div>
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Email</th><th className="px-4 py-2 text-right">Số dư</th><th className="px-4 py-2 text-right">Đã tiêu</th><th className="px-4 py-2 text-right">Job</th></tr>
          </thead>
          <tbody>
            {d?.users.map(u => (
              <tr key={u.id} onClick={() => setSel(u)} className={`cursor-pointer border-t border-line hover:bg-paper ${sel?.id === u.id ? 'bg-accent/5' : ''}`}>
                <td className="px-4 py-2.5"><div className="font-medium">{u.email}{u.is_blocked ? <span className="badge ml-2 bg-red-50 text-red-700">khoá</span> : null}</div><div className="text-xs text-muted">{u.name} · {dt(u.created_at)}</div></td>
                <td className="px-4 py-2.5 text-right font-semibold">{credit(u.balance_micro)}</td>
                <td className="px-4 py-2.5 text-right text-muted">{credit(u.spent_micro)}</td>
                <td className="px-4 py-2.5 text-right">{u.jobs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel ? <UserDetail key={sel.id} user={sel} onChange={(nu) => { load(); setSel(nu); }} /> : <div className="card p-6 text-sm text-muted">Chọn một người dùng để cộng/trừ credit.</div>}
    </div>
  );
}

function UserDetail({ user, onChange }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [ledger, setLedger] = useState([]);
  const [busy, setBusy] = useState(false);
  const loadLedger = useCallback(() => api(`/api/admin/users/${user.id}`).then(d => setLedger(d.ledger)), [user.id]);
  useEffect(() => { loadLedger(); }, [loadLedger]);

  async function adjust(sign) {
    const v = Number(String(amount).replace(',', '.'));
    if (!(v > 0)) return alert('Nhập số credit > 0');
    if (!confirm(`${sign > 0 ? 'Cộng' : 'Trừ'} ${v} credit cho ${user.email}?`)) return;
    setBusy(true);
    try {
      const r = await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action: 'adjust', credit: sign * v, note } });
      setAmount(''); setNote('');
      onChange({ ...user, balance_micro: r.balance_micro });
      loadLedger();
    } catch (e) { alert(e.message); }
    setBusy(false);
  }

  async function toggleBlock() {
    const action = user.is_blocked ? 'unblock' : 'block';
    if (!confirm(`${action === 'block' ? 'Khoá' : 'Mở khoá'} ${user.email}?`)) return;
    await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action } }).catch(e => alert(e.message));
    onChange({ ...user, is_blocked: user.is_blocked ? 0 : 1 });
  }

  return (
    <div className="card h-fit p-5">
      <div className="font-semibold">{user.email}</div>
      <div className="mt-1 text-3xl font-bold text-accent-dark">{credit(user.balance_micro)} <span className="text-sm font-normal text-muted">credit</span></div>
      <div className="mt-4 space-y-2">
        <input className="input" inputMode="decimal" placeholder="Số credit, VD 10" value={amount} onChange={e => setAmount(e.target.value)} />
        <input className="input" placeholder="Ghi chú, VD CK 260.000đ ngày 16/12" value={note} onChange={e => setNote(e.target.value)} />
        <div className="flex gap-2">
          <button disabled={busy} onClick={() => adjust(1)} className="btn-accent flex-1">+ Cộng</button>
          <button disabled={busy} onClick={() => adjust(-1)} className="btn-ghost flex-1">− Trừ</button>
        </div>
        <button onClick={toggleBlock} className="w-full text-xs text-muted underline">{user.is_blocked ? 'Mở khoá tài khoản' : 'Khoá tài khoản'}</button>
      </div>
      <h3 className="mt-6 text-sm font-semibold">Sổ cái</h3>
      <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto text-xs">
        {ledger.map(l => (
          <li key={l.id} className="flex justify-between gap-2 py-2">
            {l.kind === 'charge' ? (
              <span className="min-w-0">
                <span className="font-medium">Phí dịch</span> <span className="text-muted">{dt(l.created_at)}</span>
                <a href={`/app/jobs/${l.job_id}`} className="block truncate text-accent-dark underline">{l.file_name || `Job #${l.job_id}`}</a>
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
    </div>
  );
}

const EMPTY_MODEL = { id: '', label: '', description: '', input_price_per_m: 0, output_price_per_m: 0, vision: 1, enabled: 0, sort_order: 100 };

function Models() {
  const [models, setModels] = useState([]);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState('');
  const load = () => api('/api/admin/models').then(d => setModels(d.models));
  useEffect(() => { load(); }, []);

  async function save(m) {
    try { const d = await api('/api/admin/models', { method: 'POST', body: m }); setModels(d.models); setEdit(null); setMsg(''); }
    catch (e) { alert(e.message); }
  }
  async function remove(id) {
    if (!confirm(`Xoá ${id}?`)) return;
    const d = await api(`/api/admin/models?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); setModels(d.models);
  }
  async function sync() {
    setMsg('Đang lấy danh sách model từ nhà cung cấp…');
    try {
      const d = await api('/api/admin/models/sync', { method: 'POST' });
      setModels(d.models);
      const k = d.key;
      setMsg(`Đã thêm ${d.added} model mới, tự lấy được giá ${d.priced} model (tổng ${d.total} model chat). ${k ? 'Khoá: ' + JSON.stringify(k).slice(0, 300) : ''}`);
    } catch (e) { setMsg(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => setEdit({ ...EMPTY_MODEL })} className="btn-primary">+ Thêm model</button>
        <button onClick={sync} className="btn-ghost">Lấy danh sách từ nhà cung cấp</button>
        <span className="text-sm text-muted">Giá = USD / 1 triệu token, đúng giá nhà cung cấp tính bạn. Model giá 0 không bật được.</span>
      </div>
      {msg && <p className="rounded-lg bg-paper p-3 text-sm break-all">{msg}</p>}
      <PricePaste onDone={setModels} />
      {edit && <ModelForm m={edit} onSave={save} onCancel={() => setEdit(null)} />}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Model</th><th className="px-4 py-2 text-right">Vào $/1M</th><th className="px-4 py-2 text-right">Ra $/1M</th><th className="px-4 py-2">Ảnh</th><th className="px-4 py-2">Trạng thái</th><th /></tr>
          </thead>
          <tbody>
            {models.map(m => (
              <tr key={m.id} className="border-t border-line">
                <td className="px-4 py-2.5"><div className="font-medium">{m.label}</div><div className="font-mono text-xs text-muted">{m.id}</div></td>
                <td className="px-4 py-2.5 text-right">{m.input_price_per_m}</td>
                <td className="px-4 py-2.5 text-right">{m.output_price_per_m}</td>
                <td className="px-4 py-2.5">{m.vision ? '✓' : '—'}</td>
                <td className="px-4 py-2.5">{m.enabled ? <span className="badge bg-emerald-50 text-emerald-700">Bật</span> : <span className="badge bg-slate-100 text-slate-600">Tắt</span>}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  <button onClick={() => setEdit({ ...m })} className="text-accent-dark hover:underline">Sửa</button>
                  <button onClick={() => remove(m.id)} className="ml-3 text-muted hover:text-red-600">Xoá</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ModelForm({ m, onSave, onCancel }) {
  const [f, setF] = useState(m);
  const set = (k, transform = v => v) => e => setF(x => ({ ...x, [k]: transform(e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value) }));
  return (
    <div className="card grid gap-3 p-5 md:grid-cols-3">
      <div><label className="label">Model ID</label><input className="input font-mono" value={f.id} onChange={set('id')} placeholder="google/gemini-3.8-flash" /></div>
      <div><label className="label">Tên hiển thị</label><input className="input" value={f.label} onChange={set('label')} /></div>
      <div><label className="label">Mô tả ngắn</label><input className="input" value={f.description || ''} onChange={set('description')} /></div>
      <div><label className="label">Giá vào (USD / 1M token)</label><input className="input" inputMode="decimal" value={f.input_price_per_m} onChange={set('input_price_per_m')} /></div>
      <div><label className="label">Giá ra (USD / 1M token)</label><input className="input" inputMode="decimal" value={f.output_price_per_m} onChange={set('output_price_per_m')} /></div>
      <div><label className="label">Thứ tự</label><input className="input" inputMode="numeric" value={f.sort_order} onChange={set('sort_order')} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.vision} onChange={set('vision')} /> Đọc được ảnh (cần cho PDF/ảnh)</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.enabled} onChange={set('enabled')} /> Bật cho người dùng</label>
      <div className="flex justify-end gap-2"><button onClick={onCancel} className="btn-ghost">Huỷ</button><button onClick={() => onSave(f)} className="btn-primary">Lưu</button></div>
    </div>
  );
}

function Jobs() {
  const [jobs, setJobs] = useState([]);
  useEffect(() => { api('/api/admin/jobs').then(d => setJobs(d.jobs)); }, []);
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-paper text-left text-xs uppercase text-muted">
          <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Người dùng / file</th><th className="px-4 py-2">Model</th><th className="px-4 py-2">Tiến độ</th><th className="px-4 py-2 text-right">Token vào/ra</th><th className="px-4 py-2 text-right">Credit</th><th className="px-4 py-2">Trạng thái</th></tr>
        </thead>
        <tbody>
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
    </div>
  );
}

function Settings() {
  const [s, setS] = useState(null);
  useEffect(() => { api('/api/admin/settings').then(d => setS(d.settings)); }, []);
  if (!s) return null;
  const bonusCredit = Number(s.signup_bonus_micro) / 1e6;
  async function save(e) {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/admin/settings', { method: 'POST', body: {
        signup_bonus_micro: Math.round(Number(f.get('bonus')) * 1e6),
        vnd_per_credit: f.get('vnd'), max_upload_mb: f.get('mb'), max_pdf_pages: f.get('pages'), topup_min_vnd: f.get('minvnd'), market_vnd_per_usd: f.get('market'), result_ttl_hours: f.get('ttl'),
      } });
      alert('Đã lưu');
    } catch (err) { alert(err.message); }
  }
  return (
    <form onSubmit={save} className="card grid max-w-2xl gap-4 p-6 sm:grid-cols-2">
      <div><label className="label">Credit tặng khi đăng ký</label><input name="bonus" className="input" defaultValue={bonusCredit} inputMode="decimal" /></div>
      <div><label className="label">Giá nạp (VNĐ / credit)</label><input name="vnd" className="input" defaultValue={s.vnd_per_credit} inputMode="numeric" /></div>
      <div><label className="label">Giá USD thị trường (VNĐ)</label><input name="market" className="input" defaultValue={s.market_vnd_per_usd} inputMode="numeric" /><p className="mt-1 text-xs text-muted">Banner khuyến mại hiện giá gốc này gạch ngang; giá nạp thấp hơn thì banner mới hiện.</p></div>
      <div><label className="label">Dung lượng file tối đa (MB)</label><input name="mb" className="input" defaultValue={s.max_upload_mb} inputMode="numeric" /></div>
      <div><label className="label">Nạp tối thiểu (VNĐ)</label><input name="minvnd" className="input" defaultValue={s.topup_min_vnd} inputMode="numeric" /></div>
      <div><label className="label">Giữ bản dịch chờ tải về (giờ)</label><input name="ttl" className="input" defaultValue={s.result_ttl_hours} inputMode="numeric" /><p className="mt-1 text-xs text-muted">Quá hạn mà người dùng chưa mở lại thì máy chủ xoá bản dịch.</p></div>
      <div><label className="label">Số trang PDF tối đa</label><input name="pages" className="input" defaultValue={s.max_pdf_pages} inputMode="numeric" /></div>
      <div className="sm:col-span-2"><button className="btn-primary">Lưu cài đặt</button></div>
    </form>
  );
}

function PricePaste({ onDone }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [enable, setEnable] = useState(false);
  const [res, setRes] = useState(null);
  if (!open) return <button onClick={() => setOpen(true)} className="text-sm font-medium text-accent-dark underline">Dán bảng giá hàng loạt (copy từ trang proxyai.mailpilot.vn)</button>;
  async function go() {
    try { const d = await api('/api/admin/models/prices', { method: 'POST', body: { text, enable } }); setRes(d); onDone(d.models); }
    catch (e) { alert(e.message); }
  }
  return (
    <div className="card space-y-3 p-5">
      <p className="text-sm text-muted">Mỗi dòng một model: <code>model_id giá_vào giá_ra</code> (USD / 1M token). Ngăn cách bằng dấu cách, tab, | hoặc dấu phẩy. Dòng không đọc được sẽ bị bỏ qua.</p>
      <textarea className="input min-h-40 font-mono" value={text} onChange={e => setText(e.target.value)}
        placeholder={'google/gemini-3.8-flash   0.30   2.50\ncodex/gpt-6.2-sol | $2 | $10'} />
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enable} onChange={e => setEnable(e.target.checked)} /> Bật luôn các model này</label>
        <button onClick={go} className="btn-primary">Cập nhật giá</button>
        <button onClick={() => setOpen(false)} className="btn-ghost">Đóng</button>
      </div>
      {res && <p className="text-sm">Đã cập nhật {res.updated.length} model.{res.skipped.length > 0 && <span className="text-amber-700"> Bỏ qua {res.skipped.length} dòng: {res.skipped.slice(0, 3).join(' · ')}</span>}</p>}
    </div>
  );
}

function Payments() {
  const [d, setD] = useState(null);
  const load = () => api('/api/admin/payments').then(setD).catch(e => alert(e.message));
  useEffect(() => { load(); }, []);
  async function assign(p) {
    const email = prompt(`Gán ${p.amount_vnd.toLocaleString('vi-VN')}đ ("${p.content}") cho email:`);
    if (!email) return;
    try { await api('/api/admin/payments', { method: 'POST', body: { id: p.id, email } }); load(); } catch (e) { alert(e.message); }
  }
  if (!d) return null;
  const ST = { matched: ['Đã cộng', 'bg-emerald-50 text-emerald-700'], unmatched: ['Chưa khớp mã', 'bg-amber-50 text-amber-800'], ignored: ['Bỏ qua', 'bg-slate-100 text-slate-600'] };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Webhook SePay: <code className="rounded bg-white px-1.5 py-0.5">{d.webhook}</code> · Đã nhận {d.totals.vnd.toLocaleString('vi-VN')}đ qua {d.totals.n} giao dịch.</p>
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
                  {p.status !== 'matched' && <button onClick={() => assign(p)} className="ml-2 text-xs text-accent-dark underline">Gán cho user</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

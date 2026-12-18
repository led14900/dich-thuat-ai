'use client';
import { useEffect, useState, useId } from 'react';
import { credit, num } from '@/components/format';
import { api, KpiRow, Chips, Panel, Bar } from './ui';

const EMPTY_MODEL = { id: '', label: '', description: '', input_price_per_m: 0, output_price_per_m: 0, vision: 1, enabled: 0, sort_order: 100 };
// Chỉ gửi đúng các cột của bảng models: page_micro, usage là số liệu hiển thị.
const pickModel = ({ id, label, description, input_price_per_m, output_price_per_m, vision, enabled, sort_order }) =>
  ({ id, label, description, input_price_per_m, output_price_per_m, vision, enabled, sort_order });

export default function ModelsTab() {
  const [models, setModels] = useState([]);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  // Một thao tác ghi tại một thời điểm: bấm đúp không gửi trùng, phản hồi cũ không đóng nhầm form vừa mở.
  const [busy, setBusy] = useState(false);
  const reload = () => api('/api/admin/models').then(d => { setModels(d.models); setLoaded(true); });
  useEffect(() => { reload().catch(e => setMsg({ ok: false, text: e.message })); }, []);

  async function save(m) {
    if (busy) return false;
    setBusy(true);
    try {
      const d = await api('/api/admin/models', { method: 'POST', body: pickModel(m) });
      setModels(d.models); setEdit(null); setMsg(null);
      return true;
    } catch (e) { setMsg({ ok: false, text: e.message }); return false; }
    finally { setBusy(false); }
  }
  async function remove(id) {
    if (busy || !confirm(`Xoá ${id}?`)) return;
    setBusy(true);
    try { const d = await api(`/api/admin/models?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); setModels(d.models); setMsg({ ok: true, text: `Đã xoá ${id}.` }); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }
  async function sync() {
    if (busy) return;
    setBusy(true);
    setMsg({ ok: true, text: 'Đang lấy danh sách model từ nhà cung cấp…' });
    try {
      const d = await api('/api/admin/models/sync', { method: 'POST' });
      await reload();
      const unpriced = d.added - d.priced;
      setMsg({ ok: true, text: `Đã thêm ${d.added} model mới (tổng ${d.total} model chat).`
        + (unpriced > 0 ? ` ${unpriced} model chưa có giá: bấm Sửa, nhập giá rồi mới bật được.` : '')
        + keySummary(d.key) });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  const unpriced = (m) => !(m.input_price_per_m > 0 && m.output_price_per_m > 0);
  const counts = {
    all: models.length, on: models.filter(m => m.enabled).length, off: models.filter(m => !m.enabled).length,
    unpriced: models.filter(unpriced).length, vision: models.filter(m => m.vision).length,
  };
  const ql = q.trim().toLowerCase();
  const shown = models.filter(m => (filter === 'on' ? m.enabled : filter === 'off' ? !m.enabled : filter === 'unpriced' ? unpriced(m) : filter === 'vision' ? m.vision : true)
    && (!ql || m.id.toLowerCase().includes(ql) || String(m.label).toLowerCase().includes(ql)));
  const enabledVision = models.filter(m => m.enabled && m.vision && m.page_micro > 0);
  const cheapest = enabledVision.reduce((a, m) => (!a || m.page_micro < a.page_micro ? m : a), null);
  const used = models.filter(m => m.usage?.cost_micro > 0 || m.usage?.jobs > 0).sort((a, b) => b.usage.cost_micro - a.usage.cost_micro);
  const monthCost = used.reduce((s, m) => s + m.usage.cost_micro, 0);

  return (
    <div className="space-y-5">
      <KpiRow loading={!loaded} items={[
        { label: 'Model đang bật', value: `${num(counts.on)} / ${num(counts.all)}`, sub: 'Khách thấy trong form dịch', icon: '🧠', tone: 'accent' },
        { label: 'Đọc được ảnh', value: num(models.filter(m => m.enabled && m.vision).length), sub: 'Dịch được PDF, ảnh', icon: '🖼️' },
        { label: 'Rẻ nhất / trang', value: cheapest ? `${credit(cheapest.page_micro)} cr` : '—', sub: cheapest?.label || 'Chưa có model ảnh nào bật', icon: '🏷️' },
        { label: 'Chưa có giá', value: num(counts.unpriced), sub: counts.unpriced ? 'Nhập giá rồi mới bật được' : 'Đủ giá', icon: '✏️', tone: counts.unpriced ? 'warn' : 'default' },
        { label: 'Chi phí AI 30 ngày', value: `${credit(monthCost, 2)} cr`, sub: `${num(used.length)} model được dùng`, icon: '📊' },
      ]} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
        <div className="space-y-4">
          <div className="card space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setEdit({ ...EMPTY_MODEL, __new: true })} disabled={busy} className="btn-primary">+ Thêm model</button>
              <button type="button" onClick={sync} disabled={busy} className="btn-ghost">⟳ Lấy danh sách từ nhà cung cấp</button>
              <input className="input min-w-0 flex-1 sm:ml-auto sm:max-w-xs" type="search" placeholder="Tìm model…" aria-label="Tìm model" value={q} onChange={e => setQ(e.target.value)} />
              <Chips label="Lọc model" value={filter} onChange={setFilter} options={[
              ['all', 'Tất cả', counts.all], ['on', 'Đang bật', counts.on], ['off', 'Đang tắt', counts.off], ['vision', 'Đọc ảnh', counts.vision], ['unpriced', 'Chưa có giá', counts.unpriced],
            ]} />
            </div>
          </div>
          {msg && <p role="status" className={`rounded-lg p-3 text-sm [overflow-wrap:anywhere] ${msg.ok ? 'bg-paper' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
          {edit && <ModelForm key={edit.__new ? '__new__' : edit.id} m={edit} busy={busy} onSave={save} onCancel={() => setEdit(null)} />}
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-paper text-left text-xs uppercase text-muted">
                <tr><th className="px-4 py-2">Model</th><th className="px-4 py-2 text-right">Vào / Ra $/1M</th><th className="px-4 py-2 text-right">≈ 1 trang</th><th className="hidden px-4 py-2 text-right md:table-cell">30 ngày</th><th className="px-4 py-2">Bật</th><th /></tr>
              </thead>
              <tbody>
                {!loaded && Array.from({ length: 5 }, (_, k) => <tr key={k} className="border-t border-line"><td colSpan={6} className="px-4 py-3"><div className="skeleton h-4 w-2/3" /></td></tr>)}
                {loaded && shown.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-muted">{models.length ? 'Không có model nào khớp.' : 'Chưa có model nào. Bấm "Lấy danh sách từ nhà cung cấp".'}</td></tr>}
                {shown.map(m => (
                  <tr key={m.id} className="border-t border-line">
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-medium">{m.label}
                        {m.vision ? <span className="badge bg-sky-50 text-sky-700">ảnh</span> : <span className="badge bg-paper text-muted">chỉ văn bản</span>}
                        {cheapest?.id === m.id && <span className="badge bg-accent/15 text-accent-deep">rẻ nhất</span>}
                      </div>
                      <div className="font-mono text-xs text-muted">{m.id}</div>
                    </td>
                    <td className={`whitespace-nowrap px-4 py-2.5 text-right tabular-nums ${unpriced(m) ? 'text-amber-700' : ''}`}>{unpriced(m) ? 'chưa có giá' : `${m.input_price_per_m} / ${m.output_price_per_m}`}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{m.page_micro > 0 ? credit(m.page_micro) : '—'}</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-xs text-muted md:table-cell">{m.usage?.jobs ? <>{num(m.usage.jobs)} job<div>{credit(m.usage.cost_micro, 2)} cr</div></> : '—'}</td>
                    <td className="px-4 py-2.5">
                      <Switch on={!!m.enabled} disabled={busy || (!m.enabled && unpriced(m))} label={`${m.enabled ? 'Tắt' : 'Bật'} ${m.label}`}
                        title={!m.enabled && unpriced(m) ? 'Nhập giá trước khi bật' : undefined}
                        onClick={() => save({ ...m, enabled: m.enabled ? 0 : 1 })} />
                    </td>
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

        <aside className="space-y-5">
          <Panel title="Dùng nhiều nhất · 30 ngày" desc="Theo chi phí AI đã trừ của khách.">
            {used.length === 0 ? <p className="text-sm text-muted">Chưa có job nào trong 30 ngày.</p> : (
              <div className="space-y-3">
                {used.slice(0, 6).map(m => <Bar key={m.id} label={m.label} value={m.usage.cost_micro} max={used[0].usage.cost_micro} right={`${credit(m.usage.cost_micro, 2)} cr · ${num(m.usage.jobs)} job`} />)}
              </div>
            )}
          </Panel>
          <Panel title="Cách tính giá">
            <ul className="space-y-1.5 text-sm text-muted">
              <li>• Giá = USD / 1 triệu token, đúng giá nhà cung cấp tính bạn.</li>
              <li>• Khách bị trừ: (token vào × giá vào + token ra × giá ra) / 1.000.000.</li>
              <li>• "≈ 1 trang": ước tính trang A4 nhiều chữ, dịch song ngữ — cũng là số hiện trên trang chủ.</li>
              <li>• Model giá 0 không bật được (tránh cho dịch miễn phí bằng tiền của bạn).</li>
              <li>• PDF và ảnh chỉ dịch được bằng model có nhãn <b>ảnh</b>.</li>
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function Switch({ on, onClick, disabled, label, title }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={title} onClick={onClick} disabled={disabled}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-accent-dark' : 'bg-slate-300'}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
    </button>
  );
}

/** Thông tin khoá API từ nhà cung cấp (VD OpenRouter /key): chỉ hiện hạn mức và đã dùng, không in nguyên đối tượng. */
export function keySummary(k) {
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
  const [err, setErr] = useState('');
  const set = (k, transform = v => v) => e => setF(x => ({ ...x, [k]: transform(e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value) }));
  // Bàn phím điện thoại tiếng Việt gõ "0,15": đổi sang dấu chấm và kiểm tra trước khi gửi.
  const toNum = (v) => Number(String(v ?? '').trim().replace(',', '.'));
  function submit() {
    const input = toNum(f.input_price_per_m), output = toNum(f.output_price_per_m);
    if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return setErr('Giá vào/ra phải là số ≥ 0, VD 0.15');
    const order = String(f.sort_order ?? '').trim();
    if (order !== '' && !/^\d+$/.test(order)) return setErr('Thứ tự phải là số nguyên ≥ 0.');
    setErr('');
    onSave({ ...f, input_price_per_m: input, output_price_per_m: output, sort_order: order });
  }
  const field = (k, label, props = {}) => (
    <div><label className="label" htmlFor={`${id}-${k}`}>{label}</label><input id={`${id}-${k}`} className="input" value={f[k] ?? ''} onChange={set(k)} {...props} /></div>
  );
  return (
    <div className="card border-accent/40 p-5 shadow-md shadow-ink/5">
      <h3 className="font-semibold">{isNew ? 'Thêm model' : `Sửa ${m.label || m.id}`}</h3>
      <div className="mt-3 grid gap-3 md:grid-cols-3 [&>*]:min-w-0">
        {field('id', 'Model ID', { className: 'input font-mono disabled:bg-paper disabled:text-muted', disabled: !isNew, placeholder: 'google/gemini-3.8-flash' })}
        {field('label', 'Tên hiển thị')}
        {field('description', 'Mô tả ngắn')}
        {field('input_price_per_m', 'Giá vào (USD / 1M token)', { inputMode: 'decimal' })}
        {field('output_price_per_m', 'Giá ra (USD / 1M token)', { inputMode: 'decimal' })}
        {field('sort_order', 'Thứ tự', { inputMode: 'numeric' })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.vision} onChange={set('vision')} /> Đọc được ảnh (cần cho PDF/ảnh)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.enabled} onChange={set('enabled')} /> Bật cho người dùng</label>
        {err && <span className="text-sm text-red-600">{err}</span>}
        <div className="ml-auto flex gap-2"><button type="button" onClick={onCancel} className="btn-ghost">Huỷ</button><button type="button" onClick={submit} disabled={busy} className="btn-primary">Lưu</button></div>
      </div>
    </div>
  );
}

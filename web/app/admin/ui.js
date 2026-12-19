'use client';
import { parseUtc } from '@/components/format';
/** Thành phần dùng chung cho các tab Quản trị: gọi API, ô số liệu, nút lọc, khung có tiêu đề. */

export async function api(url, opts = {}) {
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

export const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

const TONE = {
  default: 'bg-white',
  accent: 'bg-gradient-to-br from-accent/10 to-white',
  warn: 'bg-amber-50 border-amber-200',
  danger: 'bg-red-50 border-red-200',
};

/** Ô số liệu lớn ở đầu tab. */
export function Kpi({ label, value, sub, tone = 'default', icon }) {
  return (
    <div className={`min-w-0 rounded-xl border border-line p-4 ${TONE[tone] || TONE.default}`}>
      <div className="flex items-center gap-2 text-xs font-medium text-muted">{icon && <span aria-hidden>{icon}</span>}{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums [overflow-wrap:anywhere] sm:text-2xl">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Hàng ô số liệu; đang tải thì hiện khung xám cùng kích thước (trang không nhảy). */
export function KpiRow({ items, loading }) {
  return (
    // Điện thoại 2 cột: ô lẻ cuối cùng trải hết hàng, không để trống một nửa.
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5 max-md:[&>*:last-child:nth-child(odd)]:col-span-2">
      {loading
        ? Array.from({ length: 5 }, (_, k) => <div key={k} className="rounded-xl border border-line bg-white p-4"><div className="skeleton h-3 w-1/2" /><div className="skeleton mt-2 h-6 w-2/3" /></div>)
        : items.filter(Boolean).map(it => <Kpi key={it.label} {...it} />)}
    </div>
  );
}

/** Nút lọc dạng viên thuốc, kèm số lượng. */
export function Chips({ value, onChange, options, label }) {
  // Ô chọn gọn (kèm số lượng) thay cho hàng nút: đặt cùng hàng với ô tìm kiếm, không chiếm nhiều dòng trên điện thoại.
  return (
    <select aria-label={label} title={label} value={value} onChange={e => onChange(e.target.value)}
      className="input w-auto shrink-0 py-2 pr-8">
      {options.map(([k, text, count]) => (
        <option key={k} value={k}>{text}{count != null ? ` (${Number(count).toLocaleString('vi-VN')})` : ''}</option>
      ))}
    </select>
  );
}

/** Khung có tiêu đề cho cột phải. */
export function Panel({ title, desc, children, className = '', right }) {
  return (
    <section className={`card p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="font-semibold">{title}</h2>{desc && <p className="mt-0.5 text-xs text-muted">{desc}</p>}</div>
        {right}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Vòng tròn chữ cái đầu của email (không tải ảnh Google: nhanh, không lộ IP admin cho bên thứ ba). */
export function Avatar({ email, className = 'h-9 w-9 text-sm' }) {
  const s = String(email || '?');
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = ['bg-teal-100 text-teal-800', 'bg-sky-100 text-sky-800', 'bg-indigo-100 text-indigo-800', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-800', 'bg-emerald-100 text-emerald-800'];
  return <span className={`grid shrink-0 place-items-center rounded-full font-semibold uppercase ${hues[h % hues.length]} ${className}`} aria-hidden>{s[0]}</span>;
}

/** Thanh ngang tỉ lệ (phân bố theo model, loại file…). */
export function Bar({ label, value, max, right }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate">{label}</span><span className="shrink-0 text-xs text-muted tabular-nums">{right}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-gradient-to-r from-accent to-ink-2" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function Dot({ ok, warn }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${ok ? 'bg-emerald-500' : warn ? 'bg-amber-500' : 'bg-red-500'}`} aria-hidden />;
}

export function ErrorBox({ error, onRetry }) {
  return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error} {onRetry && <button type="button" onClick={onRetry} className="font-medium underline">Thử lại</button>}</p>;
}

/** "3 giờ trước" cho thời điểm gần, ngày giờ đầy đủ cho thời điểm xa. */
export function ago(s) {
  if (!s) return '';
  const t = parseUtc(s);
  if (!Number.isFinite(t)) return s;
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  if (m < 24 * 60) return `${Math.round(m / 60)} giờ trước`;
  if (m < 30 * 24 * 60) return `${Math.round(m / 1440)} ngày trước`;
  return new Date(t).toLocaleDateString('vi-VN');
}

/** Công tắc bật/tắt. */
export function Switch({ on, onClick, disabled, label, title, describedBy }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={title} onClick={onClick} disabled={disabled} aria-describedby={describedBy}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-accent-dark' : 'bg-slate-500'}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
    </button>
  );
}

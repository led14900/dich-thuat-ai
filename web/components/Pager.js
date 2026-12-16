'use client';

/** Dãy số trang gọn: 1 … 4 5 6 … 20 */
function pageList(page, pages) {
  const set = new Set([1, pages, page - 1, page, page + 1].filter(p => p >= 1 && p <= pages));
  const arr = [...set].sort((a, b) => a - b);
  const out = [];
  arr.forEach((p, i) => { if (i && p - arr[i - 1] > 1) out.push('…' + p); out.push(p); });
  return out;
}

/**
 * Phân trang dùng chung. Ẩn khi mọi mục vừa một trang.
 * compact: chỉ "‹ 2/5 ›" cho khung hẹp (VD cột Tài liệu gần đây).
 */
export default function Pager({ page, size, total, onPage, compact = false, busy = false, className = '' }) {
  const pages = Math.max(1, Math.ceil((total || 0) / size));
  if (!total || total <= size) return null;
  const go = (p) => { if (!busy && p >= 1 && p <= pages && p !== page) onPage(p); };
  const btn = 'inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm transition-colors disabled:opacity-40';
  const from = (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  return (
    <nav aria-label="Phân trang" className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
      <span className="text-xs text-muted">{from.toLocaleString('vi-VN')}–{to.toLocaleString('vi-VN')} / {total.toLocaleString('vi-VN')}</span>
      <div className="flex items-center gap-1">
        <button onClick={() => go(page - 1)} disabled={page <= 1 || busy} className={`${btn} hover:bg-paper`} aria-label="Trang trước">‹</button>
        {compact ? (
          <span className="px-1 text-sm tabular-nums">{page}/{pages}</span>
        ) : pageList(page, pages).map(p => typeof p === 'string'
          ? <span key={p} className="px-1 text-muted">…</span>
          : <button key={p} onClick={() => go(p)} disabled={busy} aria-current={p === page ? 'page' : undefined}
              className={`${btn} ${p === page ? 'bg-ink font-semibold text-white' : 'hover:bg-paper'}`}>{p}</button>)}
        <button onClick={() => go(page + 1)} disabled={page >= pages || busy} className={`${btn} hover:bg-paper`} aria-label="Trang sau">›</button>
      </div>
    </nav>
  );
}

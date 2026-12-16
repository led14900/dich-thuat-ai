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
  // Số mục vừa giảm (xoá/lọc) mà trang chưa kịp lùi: hiển thị theo trang hợp lệ, không ra "21–18 / 18".
  const cur = Math.min(Math.max(1, page), pages);
  const go = (p) => { if (!busy && p >= 1 && p <= pages && p !== page) onPage(p); };
  // Điện thoại: vùng chạm 44px; máy tính gọn hơn.
  const btn = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-sm transition-colors disabled:opacity-40 sm:min-h-9 sm:min-w-9';
  const from = (cur - 1) * size + 1;
  const to = Math.min(total, cur * size);
  return (
    <nav aria-label="Phân trang" className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
      <span className="text-xs text-muted">{from.toLocaleString('vi-VN')}–{to.toLocaleString('vi-VN')} / {total.toLocaleString('vi-VN')}</span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => go(cur - 1)} disabled={cur <= 1 || busy} className={`${btn} hover:bg-paper`} aria-label="Trang trước">‹</button>
        {/* Dãy số đầy đủ chỉ từ sm: điện thoại 320–360px không đủ chỗ cho 9 nút, hiện dạng gọn. */}
        <span className={`px-1 text-sm tabular-nums ${compact ? '' : 'sm:hidden'}`}>{cur}/{pages}</span>
        {!compact && pageList(cur, pages).map(p => typeof p === 'string'
          ? <span key={p} className="hidden px-1 text-muted sm:inline">…</span>
          : <button type="button" key={p} onClick={() => go(p)} disabled={busy} aria-current={p === cur ? 'page' : undefined}
              className={`${btn.replace('inline-flex ', '')} hidden sm:inline-flex ${p === cur ? 'bg-ink font-semibold text-white' : 'hover:bg-paper'}`}>{p}</button>)}
        <button type="button" onClick={() => go(cur + 1)} disabled={cur >= pages || busy} className={`${btn} hover:bg-paper`} aria-label="Trang sau">›</button>
      </div>
    </nav>
  );
}

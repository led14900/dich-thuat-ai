'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { price, dt, STATUS, KIND } from '@/components/format';
import { Spinner } from '@/components/Icons';
import { listDocIds, deleteDoc } from '@/components/localDocs';
import Pager from '@/components/Pager';
import Illustration from '@/components/Illustration';

/** Sự kiện trên window báo danh sách tài liệu vừa đổi (VD vừa gửi tài liệu mới): JobList tải lại ngay. */
export const JOBS_CHANGED = 'dichai:jobs-changed';

export default function JobList({ userId }) {
  const [jobs, setJobs] = useState(null);
  const [saved, setSaved] = useState(new Set()); // job có bản dịch trong trình duyệt này
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [capped, setCapped] = useState(false);
  const [tick, setTick] = useState(0); // tăng để tải lại danh sách ngay (sau khi xoá)
  const [clearing, setClearing] = useState(false);
  const [busyIds, setBusyIds] = useState(() => new Set()); // job đang xoá (có thể xoá nhiều cái cùng lúc)
  const [expired, setExpired] = useState(false); // phiên đăng nhập hết hạn: dừng hỏi lại
  const SIZE = 10;
  const router = useRouter();
  const wasActive = useRef(false);

  useEffect(() => {
    // Chỉ hỏi lại theo nhịp khi có tài liệu đang chờ/đang dịch (hoặc vừa lỗi mạng). Không có gì chạy thì dừng hẳn,
    // tải lại khi quay lại tab (focus/visibilitychange) hoặc khi vừa gửi tài liệu mới (sự kiện JOBS_CHANGED).
    let alive = true, timer, fails = 0, inflight = false, lastAt = 0, stopped = false, again = false;
    const load = async () => {
      clearTimeout(timer); timer = undefined;
      inflight = true; lastAt = Date.now();
      let next = null;
      try {
        const r = await fetch(`/api/jobs?page=${page}&size=${SIZE}`, { cache: 'no-store' });
        // Hết phiên hoặc tài khoản bị khoá: hỏi lại cũng vô ích, nhắc đăng nhập lại.
        // Ẩn danh sách cũ (tên tài liệu, nút xoá) khi phiên đã hết.
        if (r.status === 401 || r.status === 403) { stopped = true; if (alive) { setExpired(true); setJobs([]); setSaved(new Set()); setTotal(0); } return; }
        if (!r.ok) throw new Error(String(r.status));
        const { jobs, total, active, capped, viewer_id } = await r.json();
        if (!alive) return;
        // Tab này mở với tài khoản khác (vừa đăng xuất/đăng nhập ở tab khác): đừng trộn danh sách của tài khoản
        // mới với kho bản dịch (IndexedDB) của tài khoản cũ, và đừng để nút xoá kho chạy nhầm. Tải lại trang.
        if (viewer_id != null && String(viewer_id) !== String(userId)) {
          setJobs(null); setSaved(new Set());
          window.location.reload();
          return;
        }
        // Trang đang xem bị trống (VD vừa xoá hết ở trang cuối): lùi về trang trước.
        if (!jobs?.length && page > 1) { setPage(p => Math.max(1, p - 1)); return; }
        setTotal(total || 0);
        setCapped(!!capped);
        fails = 0;
        setFailed(false);
        setExpired(false);
        setJobs(jobs || []);
        listDocIds(userId).then(ids => { if (alive) setSaved(ids); }).catch(() => {});
        const nowActive = !!active || (jobs || []).some(j => j.status === 'queued' || j.status === 'running');
        // Có tài liệu vừa dịch xong/dừng: số dư đã đổi, làm mới số dư ở form dịch và thanh đầu trang.
        if (wasActive.current && !nowActive) router.refresh();
        wasActive.current = nowActive;
        if (nowActive) next = 3000;
      } catch {
        // Lỗi mạng/máy chủ: thử lại thưa dần, đừng để danh sách treo ở khung chờ mãi.
        fails++;
        next = Math.min(60000, 3000 * 2 ** fails);
        if (alive) setFailed(true);
      } finally {
        inflight = false;
      }
      // Có yêu cầu tải trong lúc đang tải (VD vừa gửi tài liệu mới): tải lại ngay, không chạy song song.
      if (alive && again) { again = false; return load(); }
      if (alive && next != null) timer = setTimeout(load, document.hidden ? Math.max(next, 15000) : next);
    };
    const reloadNow = () => { if (!alive) return; if (inflight) again = true; else load(); };
    const kick = () => {
      if (!alive || stopped || inflight || document.hidden) return;
      if (Date.now() - lastAt < 2000) return; // focus và visibilitychange thường bắn liền nhau
      load();
    };
    const onVisible = () => { if (!document.hidden) kick(); };
    load();
    window.addEventListener('focus', kick);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(JOBS_CHANGED, reloadNow);
    return () => {
      alive = false; clearTimeout(timer);
      window.removeEventListener('focus', kick);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(JOBS_CHANGED, reloadNow);
    };
  }, [userId, page, tick, router]);

  // Xoá tài liệu khỏi danh sách: xoá nội dung còn trên máy chủ và bản lưu trong trình duyệt này.
  // Lịch sử credit vẫn giữ dòng phí của tài liệu.
  async function removeJob(j) {
    if (!confirm(`Xoá "${j.file_name}" khỏi Tài liệu gần đây?\n\nBản dịch trên máy chủ và trên trình duyệt này sẽ bị xoá, không mở lại được. Hãy tải file về trước nếu cần giữ. Lịch sử credit vẫn giữ.`)) return;
    if (clearing || busyIds.has(j.id)) return;
    setBusyIds(s => new Set(s).add(j.id));
    try {
      const r = await fetch(`/api/jobs/${j.id}`, { method: 'DELETE' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Không xoá được, thử lại sau.');
      const localOk = await deleteDoc(userId, j.id).then(() => true, () => false);
      setJobs(list => (list || []).filter(x => x.id !== j.id));
      setTick(t => t + 1);
      if (!localOk) alert('Đã xoá trên máy chủ nhưng chưa xoá được bản lưu trên trình duyệt này. Vào mục "Bản dịch đã lưu" để xoá.');
    } catch (e) { alert(e.message); }
    finally { setBusyIds(s => { const n = new Set(s); n.delete(j.id); return n; }); }
  }
  // Xoá hết: xoá mọi tài liệu đã xong khỏi danh sách, trên máy chủ và trên trình duyệt này. Tài liệu đang dịch giữ nguyên.
  async function removeAll() {
    if (clearing || busyIds.size || !confirm('Xoá hết tài liệu?\n\nMọi tài liệu đã xong (mọi trang) và mọi bản dịch đã lưu trên trình duyệt này sẽ bị xoá, không mở lại được. Tài liệu đang dịch vẫn giữ. Lịch sử credit vẫn giữ.')) return;
    setClearing(true);
    try {
      // Chụp kho trước khi gửi: bản dịch tab khác vừa lưu sau đó không bị xoá nhầm.
      const before = await listDocIds(userId);
      const r = await fetch(`/api/jobs?viewer=${encodeURIComponent(userId)}`, { method: 'DELETE' });
      const d = await r.json().catch(() => null);
      if (r.status === 409) { window.location.reload(); return; } // phiên đã đổi tài khoản ở tab khác
      if (!r.ok) throw new Error(d?.error || 'Không xoá được, thử lại sau.');
      // Chỉ xoá kho trình duyệt khi phản hồi hợp lệ và đúng tài khoản này.
      if (!d?.ok || !Array.isArray(d.active) || String(d.viewer_id) !== String(userId)) { window.location.reload(); return; }
      setJobs(null); // đang tải lại: không để danh sách đã xoá còn bấm được
      const keep = new Set(d.active.map(String));
      let failed = 0;
      for (const id of before) if (!keep.has(String(id))) await deleteDoc(userId, id).catch(() => { failed++; });
      setPage(1);
      setTick(t => t + 1);
      if (failed) alert(`Đã xoá trên máy chủ nhưng chưa xoá được ${failed} bản dịch trên trình duyệt này. Vào mục "Bản dịch đã lưu" để xoá.`);
    } catch (e) { alert(e.message); }
    finally { setClearing(false); }
  }

  return (
    <aside className="card h-fit p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-bold">Tài liệu gần đây</h2>
        {!expired && (saved.size > 0 || jobs?.some(j => j.status !== 'queued' && j.status !== 'running')) && (
          <button type="button" onClick={removeAll} disabled={clearing || busyIds.size > 0} aria-busy={clearing || undefined}
            className="inline-flex min-h-11 items-center sm:min-h-9 gap-1 rounded-lg border border-line bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
            {clearing && <Spinner className="h-3 w-3" />}Xoá hết
          </button>
        )}
      </div>
      {expired && <p className="mt-3 text-sm text-amber-800" role="alert">Phiên đăng nhập đã hết. <a href="/login" className="font-medium underline">Đăng nhập lại</a></p>}
      {failed && !expired && <p className="mt-3 text-xs text-amber-800" role="status">Không tải được danh sách, đang thử lại…</p>}
      {jobs === null && !failed && !expired && (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Đang tải">
          {[0, 1, 2].map(i => <div key={i}><div className="skeleton h-3.5 w-3/4" /><div className="skeleton mt-2 h-3 w-1/2" /></div>)}
        </div>
      )}
      {jobs?.length === 0 && (
        <div className="mt-4 flex items-center gap-3">
          <Illustration name="empty" motion="bob" sizes="64px" className="h-auto w-14 shrink-0" />
          <p className="text-sm text-muted">Chưa có tài liệu nào.</p>
        </div>
      )}
      <ul className="mt-3 divide-y divide-line">
        {jobs?.map(j => {
          const [label, cls] = STATUS[j.status] || [j.status, ''];
          const pct = j.units_total ? Math.round(((j.units_done + (j.units_failed || 0)) / j.units_total) * 100) : 0;
          return (
            <li key={j.id}>
              <Link href={`/app/jobs/${j.id}`} className="-mx-2 block rounded-lg px-2 pt-3 pb-1.5 transition-colors hover:bg-paper">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-1 text-sm font-medium">{j.file_name}</span>
                  <span className={`badge shrink-0 gap-1 ${cls}`}>{j.status === 'running' && <Spinner className="h-3 w-3" />}{label}</span>
                </div>
                <div className="mt-1 flex justify-between gap-2 text-xs text-muted">
                  <span>{KIND[j.kind]} · {j.units_done}/{j.units_total}{j.units_failed > 0 && ` · ${j.units_failed} lỗi`} · {dt(j.created_at)}</span>
                  <span className="shrink-0 whitespace-nowrap">{price(j.cost_micro)}</span>
                </div>
                {j.status === 'running' && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
                    {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
                  </div>
                )}
              </Link>
              {/* Nút Xoá nằm ngoài Link: không lồng nút bấm trong thẻ <a>. Hàng riêng, không dùng lề âm
                  chồng lên Link: chạm mép dưới tài liệu không trúng nhầm nút Xoá. */}
              {j.status !== 'queued' && j.status !== 'running' && (
                <div className="flex items-center justify-between gap-2 pb-1 text-xs">
                  {saved.has(j.id) ? <span className="text-emerald-700">Đã lưu trên trình duyệt này</span>
                    : j.content_purged_at ? <span className="text-muted">Không có trên trình duyệt này</span>
                    : j.status === 'done' ? <Link href={`/app/jobs/${j.id}`} className="text-accent-dark">Mở để lưu bản dịch</Link>
                    // Dừng giữa chừng (hết credit, huỷ, lỗi): phần đã dịch vẫn tải được tới khi máy chủ xoá.
                    : j.units_done > 0 ? <Link href={`/app/jobs/${j.id}`} className="text-accent-dark">Mở để lưu phần đã dịch</Link> : <span />}
                  <button type="button" onClick={() => removeJob(j)} disabled={clearing || busyIds.has(j.id)} className="inline-flex min-h-11 items-center gap-1 px-2 text-red-700 hover:underline disabled:opacity-50" aria-label={`Xoá ${j.file_name} khỏi danh sách`}>
                    {busyIds.has(j.id) && <Spinner className="h-3 w-3" />}Xoá
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {capped && <p className="mt-3 text-xs text-muted">Chỉ hiện 50 tài liệu gần nhất.</p>}
      <Pager page={page} size={SIZE} total={total} onPage={(p) => { setJobs(null); setPage(p); }} compact className="mt-3 border-t border-line pt-3" />
    </aside>
  );
}

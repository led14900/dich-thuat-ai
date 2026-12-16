'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { listDocs, deleteDoc, clearDocs, docSize } from '@/components/localDocs';
import { Spinner } from '@/components/Icons';
import Pager from '@/components/Pager';

const SIZE = 20;
import { MODE_LABEL } from '@/components/format';

const mb = (b) => {
  if (!b) return '0 KB';
  if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(b / 1024)).toLocaleString('vi-VN')} KB`; // dưới 1 KB vẫn hiện 1 KB, chỉ 0 mới là 0
};

/**
 * Quản lý bản dịch lưu trong trình duyệt (IndexedDB): xem dung lượng, xoá từng
 * bản hoặc xoá hết cho nhẹ máy. Máy chủ không giữ bản nào nên xoá ở đây là mất hẳn.
 */
export default function StorageManager({ userId }) {
  const [docs, setDocs] = useState(null);
  const [usage, setUsage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      const all = await listDocs(userId);
      setDocs(all.map(d => ({ id: d.id, file_name: d.file_name, mode: d.mode, target_lang: d.target_lang, saved_at: d.saved_at, units: d.units_done ?? d.units?.length, size: docSize(d) }))
        .sort((a, b) => b.size - a.size));
    } catch (e) {
      setErr(e.message); setDocs([]);
    }
    try { setUsage(await navigator.storage?.estimate?.()); } catch {}
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  // Job dừng giữa chừng (huỷ, hết credit, lỗi) còn bản trên máy chủ: xoá luôn. Job đã xoá thì bỏ qua lỗi.
  const purgeServer = (id) => fetch(`/api/jobs/${id}/purge`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'delete' }),
  }).catch(() => {});

  async function removeOne(d) {
    if (!confirm(`Xoá bản dịch "${d.file_name}" khỏi trình duyệt này? Máy chủ không giữ bản sao nên sẽ không mở lại được.`)) return;
    setBusy(true);
    try { await purgeServer(d.id); await deleteDoc(userId, d.id); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  async function removeAll() {
    if (!confirm(`Xoá toàn bộ ${docs.length} bản dịch đã lưu trên trình duyệt này? Máy chủ không giữ bản sao nên sẽ không mở lại được. Hãy tải về những file cần giữ trước.`)) return;
    setBusy(true);
    try { for (const d of docs) await purgeServer(d.id); await clearDocs(userId); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  const total = (docs || []).reduce((n, d) => n + d.size, 0);
  const pages = Math.max(1, Math.ceil((docs?.length || 0) / SIZE));
  const cur = Math.min(page, pages); // xoá bớt ở trang cuối: tự lùi trang
  const shown = (docs || []).slice((cur - 1) * SIZE, cur * SIZE);
  return (
    <div className="wrap py-6 sm:py-10">
      <h1 className="text-2xl font-bold">Bản dịch đã lưu</h1>
      <p className="mt-1 text-sm text-muted">Bản dịch nằm trong trình duyệt này, máy chủ không giữ bản nào. Xoá bớt cho nhẹ máy; file đã tải về máy vẫn còn.</p>

      <div className="card mt-6 flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
        <div><div className="text-xs text-muted">Số bản dịch</div><div className="text-xl font-bold">{docs ? docs.length : '…'}</div></div>
        <div><div className="text-xs text-muted">Dung lượng bản dịch</div><div className="text-xl font-bold">{docs ? mb(total) : '…'}</div></div>
        {/* Ước tính của trình duyệt cho cả trang web (gồm phần quản lý của trình duyệt), không chỉ bản dịch: chỉ hiện khi có bản dịch. */}
        {docs?.length > 0 && usage?.usage > 0 && <div><div className="text-xs text-muted">Trình duyệt ghi nhận cho trang</div><div className="text-xl font-bold">{mb(usage.usage)}</div></div>}
        <button onClick={removeAll} disabled={busy || !docs?.length} className="btn-ghost text-red-700 disabled:opacity-50 sm:ml-auto">{busy && <Spinner />} Xoá toàn bộ bản dịch</button>
      </div>

      {err && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>}

      <div className="card mt-4 overflow-hidden">
        {docs === null && <p className="p-6 text-sm text-muted"><Spinner /> Đang đọc bộ nhớ trình duyệt…</p>}
        {docs?.length === 0 && <p className="p-8 text-center text-sm text-muted">Trình duyệt này chưa lưu bản dịch nào.</p>}
        {docs?.length > 0 && (
          <ul className="divide-y divide-line">
            {shown.map(d => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/app/jobs/${d.id}`} className="block truncate font-medium hover:text-accent-dark">{d.file_name}</Link>
                  <div className="text-xs text-muted">{[d.target_lang, MODE_LABEL[d.mode], d.units ? `${d.units} trang/phần` : null, d.saved_at ? `lưu ${new Date(d.saved_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}` : null].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="text-sm font-semibold tabular-nums">{mb(d.size)}</span>
                <button onClick={() => removeOne(d)} disabled={busy} className="min-h-11 px-2 text-sm text-red-700 hover:underline disabled:opacity-50">Xoá</button>
              </li>
            ))}
          </ul>
        )}
        <Pager page={cur} size={SIZE} total={docs?.length || 0} onPage={setPage} className="border-t border-line px-5 py-3" />
      </div>
    </div>
  );
}

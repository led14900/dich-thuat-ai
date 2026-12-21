'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import Illustration from '@/components/Illustration';
import { listDocMeta, getDoc, deleteDoc, saveBlob } from '@/components/localDocs';
import { IconFile, Spinner } from '@/components/Icons';
import Pager from '@/components/Pager';
import { MODE_LABEL, sizeLabel } from '@/components/format';
import VideoStorage from './VideoStorage';
import PageTitle from '@/components/PageTitle';

const SIZE = 20;
const SORTS = { size: ['Nặng nhất', (a, b) => b.size - a.size], new: ['Mới lưu nhất', (a, b) => String(b.saved_at || '').localeCompare(String(a.saved_at || ''))] };


/**
 * Quản lý bản dịch lưu trong trình duyệt (IndexedDB): xem dung lượng, xoá từng
 * bản hoặc xoá hết cho nhẹ máy. Xoá ở đây xoá luôn bản tạm còn trên máy chủ (nếu có) nên là mất hẳn.
 */
export default function StorageManager({ userId, langLabels = {} }) {
  const [docs, setDocs] = useState(null);
  const [usage, setUsage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('size');

  const refreshUsage = async () => { try { setUsage(await navigator.storage?.estimate?.()); } catch {} };
  const load = useCallback(async () => {
    setErr('');
    try {
      setDocs(await listDocMeta(userId));
    } catch (e) {
      setErr(e?.message || 'Không đọc được bộ nhớ trình duyệt.'); setDocs([]);
    }
    refreshUsage();
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  // Tải file thẳng từ bản lưu trong trình duyệt: không cần máy chủ còn giữ thông tin tài liệu.
  async function download(d, f) {
    setErr('');
    try {
      const doc = await getDoc(userId, d.id);
      const base = `${(d.file_name || 'ban-dich').replace(/\.[^.]+$/, '').slice(0, 80)} - ${d.target_lang}`;
      if (!saveBlob(doc?.[f], `${base}.${f}`)) setErr('Bản lưu này không có file, hãy mở tài liệu để lưu lại.');
    } catch (e) { setErr(e?.message || 'Không đọc được bản lưu.'); }
  }

  // Bản tạm trên máy chủ phải xoá được trước, như trang tài liệu: báo "đã xoá" trong khi máy chủ còn giữ là sai.
  // 404: job không còn trên máy chủ, chỉ còn bản trong trình duyệt.
  async function purgeServer(id) {
    const r = await fetch(`/api/jobs/${id}/purge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'delete' }),
    });
    const res = (await r.json().catch(() => null)) || {};
    if (r.status === 404 && res.error) return;
    if (!r.ok || !res.purged) throw new Error(res.error || 'Không xoá được bản trên máy chủ, vui lòng thử lại.');
  }

  async function removeOne(d) {
    if (!confirm(`Xoá bản dịch "${d.file_name}" khỏi trình duyệt này? Bản tạm trên máy chủ (nếu còn) cũng bị xoá nên sẽ không mở lại được.`)) return;
    setBusy(true); setErr('');
    try {
      await purgeServer(d.id); await deleteDoc(userId, d.id);
      // Bỏ khỏi danh sách tại chỗ, không đọc lại cả kho.
      setDocs(prev => (prev || []).filter(x => x.id !== d.id));
      refreshUsage();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(false); }
  }
  async function removeAll() {
    if (!confirm(`Xoá toàn bộ ${docs.length} bản dịch đã lưu trên trình duyệt này? Bản tạm trên máy chủ (nếu còn) cũng bị xoá nên sẽ không mở lại được. Hãy tải về những file cần giữ trước.`)) return;
    setBusy(true); setErr('');
    try {
      // Xoá đúng những bản đang liệt kê: tab khác có thể vừa lưu thêm bản mới.
      const gone = new Set();
      let failed = '';
      for (const d of docs) {
        try { await purgeServer(d.id); await deleteDoc(userId, d.id); gone.add(d.id); } catch (e) { failed = e?.message || 'Không xoá được'; }
      }
      setDocs(prev => (prev || []).filter(x => !gone.has(x.id)));
      if (gone.size < docs.length) setErr(`Còn ${docs.length - gone.size} bản chưa xoá được: ${failed}`);
      refreshUsage();
    } catch (e) { setErr(e?.message || 'Không xoá được'); } finally { setBusy(false); }
  }

  const total = (docs || []).reduce((n, d) => n + d.size, 0);
  const pages = Math.max(1, Math.ceil((docs?.length || 0) / SIZE));
  const cur = Math.min(page, pages); // xoá bớt ở trang cuối: tự lùi trang
  const shown = [...(docs || [])].sort(SORTS[sort][1]).slice((cur - 1) * SIZE, cur * SIZE);
  return (
    <main className="wrap py-6 sm:py-10">
      <PageTitle Icon={IconFile} title="Bản dịch đã lưu" desc="Bản dịch nằm trong trình duyệt này; máy chủ chỉ giữ tạm bản dở dang để dịch tiếp, dịch xong và lưu ở đây thì xoá. Xoá bớt cho nhẹ máy; file đã tải về máy vẫn còn." />

      <div className="card mt-6 flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
        <div><div className="text-xs text-muted">Số bản dịch</div><div className="text-xl font-bold">{docs ? docs.length : '…'}</div></div>
        <div><div className="text-xs text-muted">Dung lượng bản dịch</div><div className="text-xl font-bold">{docs ? sizeLabel(total) : '…'}</div></div>
        {/* Ước tính của trình duyệt cho cả trang web (gồm phần quản lý của trình duyệt), không chỉ bản dịch: chỉ hiện khi có bản dịch. */}
        {docs?.length > 0 && usage?.usage > 0 && <div><div className="text-xs text-muted">Trình duyệt ghi nhận cho trang</div><div className="text-xl font-bold">{sizeLabel(usage.usage)}</div></div>}
        <button onClick={removeAll} disabled={busy || !docs?.length} className="btn-ghost text-red-700 disabled:opacity-50 sm:ml-auto">{busy && <Spinner />} Xoá toàn bộ bản dịch</button>
      </div>

      {err && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>}

      <div className="card mt-4 overflow-hidden">
        {docs === null && <p className="p-6 text-sm text-muted"><Spinner /> Đang đọc bộ nhớ trình duyệt…</p>}
        {docs?.length === 0 && (
          <div className="p-8 text-center text-sm text-muted">
            <Illustration name="empty" motion="bob" sizes="120px" className="mx-auto mb-3 h-auto w-28" />
            <p>Trình duyệt này chưa lưu bản dịch nào.</p>
            <Link href="/app" className="btn-primary mt-4">Dịch tài liệu mới</Link>
          </div>
        )}
        {docs?.length > 1 && (
          <div className="flex items-center gap-2 border-b border-line px-5 py-2 text-xs text-muted">
            Sắp xếp:
            {Object.entries(SORTS).map(([k, [label]]) => (
              <button key={k} type="button" onClick={() => { setSort(k); setPage(1); }} aria-pressed={sort === k}
                className={`min-h-11 rounded-full px-3 ${sort === k ? 'bg-accent/10 font-semibold text-accent-deep' : 'hover:bg-paper'}`}>{label}</button>
            ))}
          </div>
        )}
        {docs?.length > 0 && (
          <ul className="divide-y divide-line">
            {shown.map(d => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
                {/* Điện thoại: tên và thông tin chiếm cả dòng, nút xuống dòng dưới (không bóp tên còn vài chữ). */}
                <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                  <Link href={`/app/jobs/${d.id}`} className="block truncate font-medium hover:text-accent-dark">{d.file_name}</Link>
                  <div className="text-xs text-muted">{[langLabels[d.target_lang] || d.target_lang, MODE_LABEL[d.mode], d.units ? `${d.units} ${d.kind === 'pdf' ? 'trang' : d.kind ? 'phần' : 'trang/phần'}` : null, d.saved_at ? `lưu ${new Date(d.saved_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}` : null].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="text-sm font-semibold tabular-nums">{sizeLabel(d.size)}</span>
                <button type="button" onClick={() => download(d, 'docx')} className="min-h-11 px-2 text-sm text-accent-dark hover:underline">Word</button>
                <button type="button" onClick={() => download(d, 'md')} className="min-h-11 px-2 text-sm text-accent-dark hover:underline">Markdown</button>
                <button type="button" onClick={() => removeOne(d)} disabled={busy} className="min-h-11 px-2 text-sm text-red-700 hover:underline disabled:opacity-50">Xoá</button>
              </li>
            ))}
          </ul>
        )}
        <Pager page={cur} size={SIZE} total={docs?.length || 0} onPage={setPage} className="border-t border-line px-5 py-3" />
      </div>
      <VideoStorage userId={userId} langLabels={langLabels} onChange={refreshUsage} />
      <Link href="/app" className="mt-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-ink">← Dịch tài liệu khác</Link>
    </main>
  );
}

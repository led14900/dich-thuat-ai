'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { credit, dt, LEDGER_KIND } from '@/components/format';
import Topup from './Topup';
import PromoBanner from '@/components/PromoBanner';
import Pager from '@/components/Pager';

const SIZE = 15;

export default function Billing({ vndPerCredit, promo }) {
  const router = useRouter();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    setErr('');
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.user) throw new Error(j.error || 'Không tải được thông tin tài khoản.');
      setD(j);
    } catch (e) { setErr(e.message || 'Mất kết nối, vui lòng thử lại.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Lịch sử credit phân trang trên máy chủ (giao dịch + phí dịch gộp theo tài liệu).
  const [page, setPage] = useState(1);
  const [hist, setHist] = useState(null);
  const [histErr, setHistErr] = useState('');
  const loadHist = useCallback(async (p) => {
    setHistErr('');
    try {
      const r = await fetch(`/api/me/history?page=${p}&size=${SIZE}`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Không tải được lịch sử.');
      setHist(j);
    } catch (e) { setHistErr(e.message || 'Mất kết nối, vui lòng thử lại.'); }
  }, []);
  useEffect(() => { loadHist(page); }, [loadHist, page]);
  if (!d) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">
        {err ? <>{err} <button onClick={load} className="font-medium text-accent-dark underline">Thử lại</button></> : 'Đang tải…'}
      </main>
    );
  }

  const rows = (hist?.rows || []).map(r => r.kind === 'charge'
    ? { ...r, label: `Phí dịch: ${r.file_name || 'job #' + r.job_id}`, note: `${r.units_charged} ${r.job_kind === 'pdf' ? 'trang' : 'phần'} đã dịch` }
    : { ...r, label: LEDGER_KIND[r.kind] || r.kind });

  return (
    <main className="mx-auto w-full max-w-5xl px-3 sm:px-6 lg:px-8 py-6 sm:py-10">
      <PromoBanner {...promo} className="mb-6" />
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card p-6">
          <p className="text-sm text-muted">Số dư hiện tại</p>
          <p className="mt-1 text-4xl font-bold text-accent-dark">{credit(d.user.balance_micro)}</p>
          <p className="mt-1 text-sm text-muted">credit · 1 credit = 1 USD dùng dịch{vndPerCredit ? ` · nạp ${vndPerCredit.toLocaleString('vi-VN')}đ / credit` : ''}</p>
          <Link href="/app" className="btn-accent mt-5">Dịch tài liệu</Link>
        </div>
        <Topup email={d.user.email} onPaid={(fresh) => { setD(fresh); setPage(1); loadHist(1); router.refresh(); /* số dư trên thanh đầu trang */ }} />
      </div>

      <div className="card mt-6 overflow-x-auto">
        <h2 className="border-b border-line px-5 py-4 font-bold">Lịch sử credit</h2>
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
            <tr><th className="hidden px-5 py-3 sm:table-cell">Thời gian</th><th className="px-4 py-3 sm:px-5">Nội dung</th><th className="px-4 py-3 text-right sm:px-5">Credit</th></tr>
          </thead>
          <tbody>
            {!hist && <tr><td colSpan={3} className="px-5 py-8 text-center text-muted">{histErr ? <>{histErr} <button onClick={() => loadHist(page)} className="font-medium text-accent-dark underline">Thử lại</button></> : 'Đang tải…'}</td></tr>}
            {hist && rows.length === 0 && <tr><td colSpan={3} className="px-5 py-8 text-center text-muted">Chưa có giao dịch.</td></tr>}
            {rows.map((r, i) => (
              <tr key={`${r.kind}:${r.sort_id}:${i}`} className="border-t border-line">
                <td className="hidden whitespace-nowrap px-5 py-3 text-muted sm:table-cell">{dt(r.created_at)}</td>
                <td className="px-4 py-3 sm:px-5">
                  {r.job_id ? <Link href={`/app/jobs/${r.job_id}`} className="font-medium hover:underline">{r.label}</Link> : <span className="font-medium">{r.label}</span>}
                  {r.note && <div className="text-xs text-muted">{r.note}</div>}
                  <div className="text-xs text-muted sm:hidden">{dt(r.created_at)}</div>
                </td>
                <td className={`whitespace-nowrap px-4 py-3 align-top sm:px-5 text-right font-semibold ${r.amount_micro < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                  {r.amount_micro > 0 ? '+' : ''}{credit(r.amount_micro)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager page={page} size={SIZE} total={hist?.total || 0} onPage={setPage} className="border-t border-line px-4 py-3 sm:px-5" />
      </div>
    </main>
  );
}

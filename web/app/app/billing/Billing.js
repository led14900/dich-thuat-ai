'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { balance, price, dt, LEDGER_KIND, jobHref } from '@/components/format';
import Topup from './Topup';
import PromoBanner from '@/components/PromoBanner';
import Pager from '@/components/Pager';
import Illustration from '@/components/Illustration';
import PageTitle from '@/components/PageTitle';
import { IconWallet } from '@/components/Icons';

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
  const [histLoading, setHistLoading] = useState(false);
  const [histTick, setHistTick] = useState(0); // tăng để tải lại trang lịch sử hiện tại (VD vừa nạp tiền)
  const histSeq = useRef(0);                   // chuyển trang nhanh: chỉ nhận phản hồi của lần hỏi mới nhất
  const loadHist = useCallback(async (p) => {
    const seq = ++histSeq.current;
    setHistErr(''); setHistLoading(true);
    try {
      const r = await fetch(`/api/me/history?page=${p}&size=${SIZE}`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (seq !== histSeq.current) return;
      if (!r.ok) throw new Error(j.error || 'Không tải được lịch sử.');
      setHist(j);
    } catch (e) {
      if (seq === histSeq.current) setHistErr(e.message || 'Mất kết nối, vui lòng thử lại.');
    } finally {
      if (seq === histSeq.current) setHistLoading(false);
    }
  }, []);
  useEffect(() => { loadHist(page); }, [loadHist, page, histTick]);
  if (!d) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">
        {err ? <>{err} <button onClick={load} className="font-medium text-accent-dark underline">Thử lại</button></> : 'Đang tải…'}
      </main>
    );
  }

  const rows = (hist?.rows || []).map(r => r.kind === 'charge'
    ? { ...r, label: `${r.job_kind === 'video' ? 'Phí lồng tiếng' : 'Phí dịch'}: ${r.file_name || 'job #' + r.job_id}`, note: `${r.units_charged} ${r.job_kind === 'pdf' ? 'trang' : 'phần'} đã ${r.job_kind === 'video' ? 'xong' : 'dịch'}${r.estimated ? ' · một phần phí tính theo token ước tính' : ''}` }
    : { ...r, label: LEDGER_KIND[r.kind] || r.kind });

  return (
    <main className="wrap py-6 sm:py-10">
      <PageTitle Icon={IconWallet} title="Credit và nạp tiền" desc="Một số dư dùng chung cho dịch tài liệu, Dịch Cabin và lồng tiếng video." className="mb-6" />
      <PromoBanner {...promo} className="mb-6" />
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card relative overflow-hidden p-6">
          <Illustration name="login" motion="bob" sizes="160px" className="pointer-events-none absolute -bottom-2 right-2 hidden h-auto w-36 opacity-90 sm:block" />
          <p className="text-sm text-muted">Số dư hiện tại</p>
          <p className="mt-1 text-4xl font-bold text-accent-dark">{balance(d.user.balance_micro, { unit: false })}</p>
          <p className="mt-1 text-sm text-muted">credit · 1 credit = 1 USD dùng dịch{vndPerCredit ? ` · nạp ${vndPerCredit.toLocaleString('vi-VN')}đ / credit` : ''}</p>
          <Link href="/app" className="btn-accent mt-5">Dịch tài liệu</Link>
        </div>
        <Topup email={d.user.email} onPaid={(fresh) => {
          setD(fresh);
          // Một đường tải lại duy nhất: về trang 1 (nếu đang ở trang khác) và hỏi lại lịch sử qua effect.
          setPage(1); setHistTick(t => t + 1);
          router.refresh(); /* số dư trên thanh đầu trang */
        }} />
      </div>

      <div className="card mt-6 overflow-x-auto">
        <h2 className="flex items-center gap-2 border-b border-line px-5 py-4 font-bold">Lịch sử credit{histLoading && hist && <span className="text-xs font-normal text-muted">Đang tải…</span>}</h2>
        {/* Lỗi khi đã có dữ liệu cũ (VD chuyển trang): báo rõ, đừng để bảng cũ trông như trang mới. */}
        {histErr && hist && (
          <p className="border-b border-line bg-red-50 px-5 py-3 text-sm text-red-700" role="alert">
            {histErr} <button type="button" onClick={() => loadHist(page)} className="font-medium underline">Thử lại</button>
          </p>
        )}
        <table className={`w-full text-sm transition-opacity ${histLoading && hist ? 'opacity-60' : ''}`}>
          <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
            <tr><th className="hidden w-48 px-5 py-3 sm:table-cell">Thời gian</th><th className="px-4 py-3 sm:px-5">Nội dung</th><th className="px-4 py-3 text-right sm:px-5">Credit</th></tr>
          </thead>
          <tbody>
            {!hist && <tr><td colSpan={3} className="px-5 py-8 text-center text-muted">{histErr ? <>{histErr} <button onClick={() => loadHist(page)} className="font-medium text-accent-dark underline">Thử lại</button></> : 'Đang tải…'}</td></tr>}
            {hist && rows.length === 0 && <tr><td colSpan={3} className="px-5 py-8 text-center text-muted">Chưa có giao dịch.</td></tr>}
            {rows.map((r, i) => (
              <tr key={`${r.kind}:${r.sort_id}:${i}`} className="border-t border-line">
                <td className="hidden whitespace-nowrap px-5 py-3 text-muted sm:table-cell">{dt(r.created_at)}</td>
                <td className="px-4 py-3 sm:px-5">
                  {r.job_id ? <Link href={jobHref(r.job_id, r.job_kind)} className="font-medium hover:underline">{r.label}</Link> : <span className="font-medium">{r.label}</span>}
                  {r.note && <div className="text-xs text-muted">{r.note}</div>}
                  <div className="text-xs text-muted sm:hidden">{dt(r.created_at)}</div>
                </td>
                <td className={`whitespace-nowrap px-4 py-3 align-top sm:px-5 text-right font-semibold ${r.amount_micro < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                  {r.amount_micro > 0 ? '+' : ''}{price(r.amount_micro, { unit: false })}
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

'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { credit, dt, LEDGER_KIND } from '@/components/format';

export default function Billing({ vndPerCredit, contact }) {
  const [d, setD] = useState(null);
  useEffect(() => { fetch('/api/me', { cache: 'no-store' }).then(r => r.json()).then(setD); }, []);
  if (!d) return <main className="mx-auto max-w-4xl px-4 py-16 text-center text-muted">Đang tải…</main>;

  const rows = [
    ...d.ledger.map(l => ({ ...l, label: LEDGER_KIND[l.kind] || l.kind })),
    ...d.charges.map(c => ({ ...c, kind: 'charge', label: `Phí dịch: ${c.file_name || 'job #' + c.job_id}`, note: `${c.n} lượt trừ theo trang/đoạn` })),
  ].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card p-6">
          <p className="text-sm text-muted">Số dư hiện tại</p>
          <p className="mt-1 text-4xl font-bold text-accent-dark">{credit(d.user.balance_micro)}</p>
          <p className="mt-1 text-sm text-muted">credit · 1 credit = 1 USD{vndPerCredit ? ` ≈ ${vndPerCredit.toLocaleString('vi-VN')}đ` : ''}</p>
          <Link href="/app" className="btn-accent mt-5">Dịch tài liệu</Link>
        </div>
        <div className="card p-6">
          <h2 className="font-bold">Nạp credit</h2>
          <p className="mt-2 text-sm text-muted">
            Hiện tại credit được nạp thủ công. Chuyển khoản và gửi email tài khoản của bạn
            (<b className="text-ink">{d.user.email}</b>) cho quản trị viên để được cộng credit.
          </p>
          {contact && <p className="mt-3 rounded-lg bg-paper p-3 text-sm">{contact}</p>}
          <p className="mt-3 text-xs text-muted">Sắp có: nạp tự động qua chuyển khoản VietQR.</p>
        </div>
      </div>

      <div className="card mt-6 overflow-x-auto">
        <h2 className="border-b border-line px-5 py-4 font-bold">Lịch sử credit</h2>
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-xs uppercase tracking-wide text-muted">
            <tr><th className="px-5 py-3">Thời gian</th><th className="px-5 py-3">Nội dung</th><th className="px-5 py-3 text-right">Credit</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={3} className="px-5 py-8 text-center text-muted">Chưa có giao dịch.</td></tr>}
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="whitespace-nowrap px-5 py-3 text-muted">{dt(r.created_at)}</td>
                <td className="px-5 py-3">
                  {r.job_id ? <Link href={`/app/jobs/${r.job_id}`} className="font-medium hover:underline">{r.label}</Link> : <span className="font-medium">{r.label}</span>}
                  {r.note && <div className="text-xs text-muted">{r.note}</div>}
                </td>
                <td className={`whitespace-nowrap px-5 py-3 text-right font-semibold ${r.amount_micro < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                  {r.amount_micro > 0 ? '+' : ''}{credit(r.amount_micro)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

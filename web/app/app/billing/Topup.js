'use client';
import { useEffect, useState, useRef } from 'react';
import { credit } from '@/components/format';

const PRESETS = [20_000, 50_000, 130_000, 260_000, 500_000];

/** Nạp credit: chọn số tiền → hiện VietQR → tự cập nhật khi SePay báo đã nhận tiền. */
export default function Topup({ balance, onPaid, email }) {
  const [info, setInfo] = useState(null);
  const [amount, setAmount] = useState(130_000);
  const [qr, setQr] = useState(null);
  const [err, setErr] = useState('');
  const [paid, setPaid] = useState(null);
  const start = useRef(balance);

  useEffect(() => { fetch('/api/topup').then(r => r.json()).then(setInfo); }, []);

  // Đang hiện QR: hỏi số dư mỗi 4 giây, tăng lên là tiền đã về.
  useEffect(() => {
    if (!qr) return;
    start.current = balance;
    const t = setInterval(async () => {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      if (d.user.balance_micro > start.current) {
        setPaid(d.user.balance_micro - start.current);
        setQr(null);
        onPaid?.(d);
      }
    }, 4000);
    return () => clearInterval(t);
  }, [qr]); // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setErr(''); setPaid(null);
    const r = await fetch(`/api/topup?amount=${amount}`);
    const d = await r.json();
    if (!r.ok) return setErr(d.error);
    setQr(d);
  }

  if (!info) return <div className="card p-6 text-sm text-muted">Đang tải…</div>;

  if (!info.enabled) {
    return (
      <div className="card p-6">
        <h2 className="font-bold">Nạp credit</h2>
        <p className="mt-2 text-sm text-muted">
          Chuyển khoản và gửi email tài khoản (<b className="text-ink">{email}</b>) cho quản trị viên để được cộng credit.
        </p>
      </div>
    );
  }

  return (
    <div className="card p-6">
      <h2 className="font-bold">Nạp credit bằng chuyển khoản</h2>
      <p className="mt-1 text-xs text-muted">1 credit = {info.vnd_per_credit.toLocaleString('vi-VN')}đ · Tự động cộng sau khoảng 1 phút</p>

      {paid && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">✓ Đã nhận tiền, cộng {credit(paid)} credit. Cảm ơn bạn!</p>}

      {!qr ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            {PRESETS.map(v => (
              <button key={v} type="button" onClick={() => setAmount(v)}
                className={`min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm font-medium transition-colors ${amount === v ? 'border-accent bg-accent/10 text-accent-dark' : 'border-line hover:border-accent/50'}`}>
                <span className="block">{v.toLocaleString('vi-VN')}đ</span>
                <span className="block text-xs font-normal text-muted">{(v / info.vnd_per_credit).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} credit</span>
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <input className="input" inputMode="numeric" value={amount.toLocaleString('vi-VN')}
              onChange={e => setAmount(Number(e.target.value.replace(/\D/g, '')) || 0)} />
            <span className="whitespace-nowrap text-sm text-muted">≈ {(amount / info.vnd_per_credit).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} credit</span>
          </div>
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <button onClick={create} className="btn-accent mt-4 w-full">Tạo mã QR</button>
        </>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-[180px_1fr]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.qr} alt="Mã QR chuyển khoản" className="w-full rounded-lg border border-line" />
          <dl className="space-y-2 text-sm">
            <div><dt className="text-muted">Ngân hàng</dt><dd className="font-semibold">{qr.bank}</dd></div>
            <div><dt className="text-muted">Số tài khoản</dt><dd className="font-semibold">{qr.account_number}</dd></div>
            {qr.account_name && <div><dt className="text-muted">Chủ tài khoản</dt><dd className="font-semibold">{qr.account_name}</dd></div>}
            <div><dt className="text-muted">Số tiền</dt><dd className="font-semibold">{qr.amount.toLocaleString('vi-VN')}đ</dd></div>
            <div><dt className="text-muted">Nội dung (bắt buộc)</dt><dd className="font-mono text-lg font-bold text-accent-dark">{qr.code}</dd></div>
            <p className="flex items-center gap-2 pt-1 text-xs text-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />Đang chờ tiền về…</p>
            <button onClick={() => setQr(null)} className="text-xs text-muted underline">Đổi số tiền</button>
          </dl>
        </div>
      )}
    </div>
  );
}

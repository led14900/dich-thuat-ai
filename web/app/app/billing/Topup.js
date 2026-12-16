'use client';
import { useCallback, useEffect, useState, useRef } from 'react';
import { credit } from '@/components/format';
import { Spinner } from '@/components/Icons';

const PRESETS = [20_000, 50_000, 150_000, 300_000, 500_000];

// Khoá nhận diện một dòng nạp tiền trong sổ cái (API không trả id).
const topupKey = (l) => `${l.created_at}|${l.amount_micro}|${l.balance_after_micro}`;
const topupKeys = (me) => new Set((me?.ledger || []).filter(l => l.kind === 'topup').map(topupKey));

/** Nút chép nhanh: trên điện thoại không quét được QR đang hiện trên chính màn hình đó. */
function CopyButton({ text, label }) {
  const [ok, setOk] = useState(null); // true: đã chép, false: trình duyệt chặn
  async function copy() {
    try { await navigator.clipboard.writeText(String(text)); setOk(true); } catch { setOk(false); }
    setTimeout(() => setOk(null), 2500);
  }
  return (
    <button type="button" onClick={copy} aria-label={`Chép ${label}`} className="ml-2 inline-flex min-h-8 items-center rounded-md border border-line px-2 text-xs font-medium text-muted hover:text-ink">
      <span aria-live="polite">{ok ? 'Đã chép' : ok === false ? 'Không chép được, hãy gõ tay' : 'Chép'}</span>
    </button>
  );
}

/**
 * Nạp credit: chọn số tiền → hiện VietQR → tự cập nhật khi SePay báo đã nhận tiền.
 * Nhận biết tiền về bằng dòng "Nạp credit" mới trong sổ cái (không so số dư: job đang dịch
 * song song làm số dư giảm, admin cộng tay làm số dư tăng).
 */
export default function Topup({ onPaid, email }) {
  const [info, setInfo] = useState(null);
  const [infoErr, setInfoErr] = useState('');
  const [amount, setAmount] = useState(150_000);
  const [qr, setQr] = useState(null);
  const [err, setErr] = useState('');
  const [paid, setPaid] = useState(null);
  const [busy, setBusy] = useState(false);
  const seen = useRef(null); // các dòng nạp tiền đã có trước khi hiện QR
  const onPaidRef = useRef(onPaid);
  useEffect(() => { onPaidRef.current = onPaid; }, [onPaid]);

  const loadInfo = useCallback(async () => {
    setInfoErr('');
    try {
      const r = await fetch('/api/topup', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Không tải được thông tin nạp tiền.');
      setInfo(d);
      if (d.min_vnd > 0) setAmount(a => Math.max(a, d.min_vnd));
    } catch (e) { setInfoErr(e.message || 'Mất kết nối, vui lòng thử lại.'); }
  }, []);
  useEffect(() => { loadInfo(); }, [loadInfo]);

  // Đang hiện QR: hỏi sổ cái mỗi 4 giây (lần sau chỉ gửi khi lần trước đã xong).
  useEffect(() => {
    if (!qr) return;
    let alive = true, timer;
    const check = async () => {
      try {
        const r = await fetch('/api/me', { cache: 'no-store' });
        if (r.ok) {
          const d = await r.json();
          if (!alive) return;
          const fresh = (d.ledger || []).filter(l => l.kind === 'topup' && !seen.current.has(topupKey(l)));
          if (fresh.length) {
            setPaid(fresh.reduce((sum, l) => sum + l.amount_micro, 0));
            setQr(null);
            onPaidRef.current?.(d);
            return;
          }
        }
      } catch { /* mạng chập chờn: hỏi lại lượt sau */ }
      if (alive) timer = setTimeout(check, 4000);
    };
    timer = setTimeout(check, 4000);
  return () => { alive = false; clearTimeout(timer); };
  }, [qr]);

  async function create() {
    if (busy) return;
    setErr(''); setPaid(null); setBusy(true);
    try {
      // Ghi nhận các lần nạp đã có để chỉ báo lần nạp mới.
      const [rq, rm] = await Promise.all([
        fetch(`/api/topup?amount=${amount}`, { cache: 'no-store' }),
        fetch('/api/me', { cache: 'no-store' }),
      ]);
      const d = await rq.json().catch(() => ({}));
      if (!rq.ok) throw new Error(d.error || 'Không tạo được mã QR.');
      const me = await rm.json().catch(() => null);
      if (!rm.ok || !me) throw new Error('Không tải được thông tin tài khoản, vui lòng thử lại.');
      seen.current = topupKeys(me);
      setQr(d);
    } catch (e) {
      setErr(e.message || 'Mất kết nối, vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  if (!info) {
    return (
      <div className="card p-6 text-sm text-muted">
        {infoErr ? <>{infoErr} <button onClick={loadInfo} className="font-medium text-accent-dark underline">Thử lại</button></> : 'Đang tải…'}
      </div>
    );
  }
  const rate = Number(info.vnd_per_credit) > 0 ? Number(info.vnd_per_credit) : 0;
  const toCredit = (v, digits) => (rate ? (v / rate).toLocaleString('vi-VN', { maximumFractionDigits: digits }) : '?');

  if (!info.enabled || !rate) {
    return (
      <div className="card p-6">
        <h2 className="font-bold">Nạp credit</h2>
        <p className="mt-2 text-sm text-muted">
          Chuyển khoản và gửi email tài khoản (<b className="text-ink">{email}</b>) cho quản trị viên để được cộng credit.
        </p>
      </div>
    );
  }

  const minVnd = Number(info?.min_vnd) || 0;
  return (
    <div className="card p-6">
      <h2 className="font-bold">Nạp credit bằng chuyển khoản</h2>
      <p className="mt-1 text-xs text-muted">1 credit = {rate.toLocaleString('vi-VN')}đ · Tự động cộng sau khoảng 1 phút</p>

      {paid && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">✓ Đã nhận tiền, cộng {credit(paid)} credit. Cảm ơn bạn!</p>}

      {!qr ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            {PRESETS.filter(v => v >= minVnd).map(v => (
              <button key={v} type="button" onClick={() => setAmount(v)}
                className={`min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm font-medium transition-colors ${amount === v ? 'border-accent bg-accent/10 text-accent-dark' : 'border-line hover:border-accent/50'}`}>
                <span className="block">{v.toLocaleString('vi-VN')}đ</span>
                <span className="block text-xs font-normal text-muted">{toCredit(v, 1)} credit</span>
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <input className="input" inputMode="numeric" aria-label="Số tiền nạp (đồng)" value={amount.toLocaleString('vi-VN')}
              onChange={e => setAmount(Number(e.target.value.replace(/\D/g, '')) || 0)} />
            <span className="whitespace-nowrap text-sm text-muted">≈ {toCredit(amount, 2)} credit</span>
          </div>
          {amount > 0 && amount < minVnd && <p className="mt-2 text-sm text-amber-700">Tối thiểu {minVnd.toLocaleString('vi-VN')}đ mỗi lần nạp.</p>}
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <button onClick={create} disabled={busy || !amount || amount < minVnd} className="btn-accent mt-4 w-full">{busy && <Spinner />} Tạo mã QR</button>
        </>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-[180px_1fr]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.qr} alt="Mã QR chuyển khoản" className="w-full rounded-lg border border-line" />
          <dl className="space-y-2 text-sm">
            <div><dt className="text-muted">Ngân hàng</dt><dd className="font-semibold">{qr.bank}</dd></div>
            <div><dt className="text-muted">Số tài khoản</dt><dd className="font-semibold">{qr.account_number}<CopyButton text={qr.account_number} label="số tài khoản" /></dd></div>
            {qr.account_name && <div><dt className="text-muted">Chủ tài khoản</dt><dd className="font-semibold">{qr.account_name}</dd></div>}
            <div><dt className="text-muted">Số tiền</dt><dd className="font-semibold">{qr.amount.toLocaleString('vi-VN')}đ<CopyButton text={qr.amount} label="số tiền" /></dd></div>
            <div><dt className="text-muted">Nội dung (bắt buộc)</dt><dd className="font-mono text-lg font-bold text-accent-dark">{qr.code}<CopyButton text={qr.code} label="nội dung chuyển khoản" /></dd></div>
            <p className="flex items-center gap-2 pt-1 text-xs text-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />Đang chờ tiền về…</p>
            <button onClick={() => setQr(null)} className="text-xs text-muted underline">Đổi số tiền</button>
          </dl>
        </div>
      )}
    </div>
  );
}

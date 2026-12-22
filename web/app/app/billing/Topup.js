'use client';
import { useCallback, useEffect, useState, useRef } from 'react';
import { balance } from '@/components/format';
import { Spinner } from '@/components/Icons';

const PRESETS = [20_000, 50_000, 150_000, 300_000, 500_000];

/** Nút chép nhanh: trên điện thoại không quét được QR đang hiện trên chính màn hình đó. */
function CopyButton({ text, label }) {
  const [ok, setOk] = useState(null); // true: đã chép, false: trình duyệt chặn
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try { await navigator.clipboard.writeText(String(text)); setOk(true); } catch { setOk(false); }
    // Bấm liên tiếp: hẹn giờ cũ không được tắt sớm chữ "Đã chép" của lần mới.
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOk(null), 2500);
  }
  return (
    <button type="button" onClick={copy} aria-label={`Chép ${label}`} title={ok === false ? 'Trình duyệt chặn chép, hãy gõ tay' : undefined}
      className="ml-2 inline-flex min-h-10 items-center rounded-md border border-line px-2.5 text-xs font-medium text-muted hover:text-ink">
      <span aria-live="polite">{ok ? 'Đã chép' : ok === false ? 'Lỗi chép, gõ tay' : 'Chép'}</span>
    </button>
  );
}

const POLL_MS = 4000;
const LONG_WAIT_MS = 10 * 60_000; // chờ quá lâu: nhắc cách xử lý thay vì chỉ "Đang chờ" mãi

/**
 * Nạp credit: chọn số tiền → hiện VietQR → tự cập nhật khi SePay báo đã nhận tiền.
 * Mỗi mã QR có một mã yêu cầu ở máy chủ (chốt tỷ giá). Chỉ báo "đã nhận tiền" khi đúng giao dịch của mã này
 * được cộng (khớp mã ngắn trong nội dung, hoặc khớp số tiền khi nội dung không có mã ngắn); khoản nạp khác về
 * trong lúc chờ (QR cũ, số tiền khác) thì báo riêng, không đóng QR.
 */
export default function Topup({ onPaid, email }) {
  const [info, setInfo] = useState(null);
  const [infoErr, setInfoErr] = useState('');
  const [amountText, setAmountText] = useState('150000'); // giữ chuỗi gõ vào: xoá hết được, không nhảy con trỏ
  const amount = Number(amountText.replace(/\D/g, '')) || 0;
  const setAmount = (v) => setAmountText(String(typeof v === 'function' ? v(amount) : v));
  const [expired, setExpired] = useState(false);   // phiên đăng nhập hết: dừng chờ
  const [longWait, setLongWait] = useState(false);
  const [qrBroken, setQrBroken] = useState(false); // ảnh QR không tải được
  const [qr, setQr] = useState(null);
  const [err, setErr] = useState('');
  const [paid, setPaid] = useState(null);
  const [other, setOther] = useState(0); // credit từ khoản nạp khác về trong lúc chờ mã QR này
  const [busy, setBusy] = useState(false);
  const onPaidRef = useRef(onPaid);
  useEffect(() => { onPaidRef.current = onPaid; }, [onPaid]);

  const loadInfo = useCallback(async () => {
    setInfoErr('');
    try {
      const r = await fetch('/api/topup', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Không tải được thông tin nạp tiền.');
      setInfo(d);
      if (d.min_vnd > 0) setAmountText(a => String(Math.max(Number(a) || 0, d.min_vnd)));
    } catch (e) { setInfoErr(e.message || 'Mất kết nối, vui lòng thử lại.'); }
  }, []);
  useEffect(() => { loadInfo(); }, [loadInfo]);

  // Đang hiện QR: hỏi trạng thái mã này mỗi 4 giây (lần sau chỉ gửi khi lần trước đã xong).
  // Tab ẩn (đang ở app ngân hàng) thì tạm dừng, quay lại thì hỏi ngay; lỗi mạng thì giãn dần.
  useEffect(() => {
    if (!qr) return;
    setLongWait(false); setExpired(false); setQrBroken(false);
    let alive = true, timer, fails = 0, inFlight = false;
    const started = Date.now();
    const schedule = (ms) => { clearTimeout(timer); if (alive && !document.hidden) timer = setTimeout(check, ms); };
    // Khoản khác đã về trước khi hiện QR này (máy chủ trả kèm lúc tạo QR) thì không báo lại.
    let otherSeen = Number(qr.other_micro) || 0;
    // Số dư và lịch sử ở trang Credit lấy từ /api/me: tải lại khi có tiền về.
    // force: lúc đã nhận đúng tiền thì QR vừa đóng (vòng hỏi này đã dừng) nhưng vẫn phải cập nhật số dư.
    const refreshMe = async (force) => {
      const r = await fetch('/api/me', { cache: 'no-store' }).catch(() => null);
      const me = r?.ok ? await r.json().catch(() => null) : null;
      if ((force || alive) && me) onPaidRef.current?.(me);
    };
    const check = async () => {
      if (!alive || inFlight) return;
      inFlight = true;
      try {
        const r = await fetch(`/api/topup?request=${encodeURIComponent(qr.request_id)}`, { cache: 'no-store' });
        if (!alive) return;
        if (r.status === 401 || r.status === 403) { setExpired(true); return; }
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        if (!alive) return;
        fails = 0;
        if (d.status === 'paid') {
          setPaid(d.credit_micro);
          setQr(null);
          refreshMe(true);
          return;
        }
        if (d.other_micro > otherSeen) {
          otherSeen = d.other_micro;
          setOther(d.other_micro);
          refreshMe();
        }
      } catch { fails++; /* mạng chập chờn: hỏi lại lượt sau */ } finally { inFlight = false; }
      if (Date.now() - started > LONG_WAIT_MS) setLongWait(true);
      schedule(Math.min(60_000, POLL_MS * 2 ** fails));
    };
    const onVis = () => { if (!document.hidden) { clearTimeout(timer); check(); } };
    document.addEventListener('visibilitychange', onVis);
    schedule(POLL_MS);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [qr]);

  async function create() {
    if (busy) return;
    setErr(''); setPaid(null); setOther(0); setBusy(true);
    try {
      const rq = await fetch('/api/topup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount }) });
      const d = await rq.json().catch(() => ({}));
      if (!rq.ok) throw new Error(d.error || 'Không tạo được mã QR.');
      if (!d.request_id) throw new Error('Không tạo được mã QR, vui lòng thử lại.');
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
    <div className="card @container min-w-0 p-6">
      <h2 className="font-bold">Nạp credit bằng chuyển khoản</h2>
      <p className="mt-1 text-xs text-muted">1 credit = {rate.toLocaleString('vi-VN')}đ · Tự động cộng sau khoảng 1 phút</p>

      {paid && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800" role="status">✓ Đã nhận tiền, cộng {balance(paid)}. Cảm ơn bạn!</p>}

      {!qr ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            {PRESETS.filter(v => v >= minVnd).map(v => (
              <button key={v} type="button" onClick={() => setAmount(v)}
                className={`min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm font-medium transition-colors ${amount === v ? 'border-accent bg-accent/10 text-accent-deep' : 'border-line hover:border-accent/50'}`}>
                <span className="block">{v.toLocaleString('vi-VN')}đ</span>
                <span className="block text-xs font-normal text-muted">{toCredit(v, 1)} credit</span>
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input className="input min-w-0 flex-1 basis-40" inputMode="numeric" aria-label="Số tiền nạp (đồng)" value={amountText} placeholder="Nhập số tiền"
              onChange={e => setAmountText(e.target.value.replace(/\D/g, '').slice(0, 12))} />
            <span className="whitespace-nowrap text-sm text-muted">{amount.toLocaleString('vi-VN')}đ ≈ {toCredit(amount, 2)} credit</span>
          </div>
          {amount > 0 && amount < minVnd && <p className="mt-2 text-sm text-amber-700">Tối thiểu {minVnd.toLocaleString('vi-VN')}đ mỗi lần nạp.</p>}
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <button type="button" onClick={create} disabled={busy || !amount || amount < minVnd} className="btn-accent mt-4 w-full">{busy && <Spinner />} Tạo mã QR</button>
        </>
      ) : (
        // Chia cột theo bề rộng thật của thẻ (container query), không theo màn hình: trang Credit chia 2 cột từ md
        // nên ở ~768px thẻ còn rất hẹp, QR cạnh thông tin sẽ làm số tài khoản tràn ra ngoài.
        <div className="mt-4 grid gap-4 @sm:grid-cols-[160px_minmax(0,1fr)]">
          {qrBroken
            ? <p className="grid aspect-square w-full max-w-60 place-items-center rounded-lg border border-line bg-paper p-3 text-center text-xs text-muted">Không tải được ảnh QR. Hãy chuyển khoản theo thông tin bên cạnh.</p>
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={qr.qr} alt="Mã QR chuyển khoản" onError={() => setQrBroken(true)} className="aspect-square w-full max-w-60 rounded-lg border border-line bg-paper" />}
          <div className="min-w-0">
          <dl className="space-y-2 text-sm [&_dd]:[overflow-wrap:anywhere]">
            <div><dt className="text-muted">Ngân hàng</dt><dd className="font-semibold">{qr.bank}</dd></div>
            <div><dt className="text-muted">Số tài khoản</dt><dd className="font-semibold">{qr.account_number}<CopyButton text={qr.account_number} label="số tài khoản" /></dd></div>
            {qr.account_name && <div><dt className="text-muted">Chủ tài khoản</dt><dd className="font-semibold">{qr.account_name}</dd></div>}
            <div><dt className="text-muted">Số tiền</dt><dd className="font-semibold">{qr.amount.toLocaleString('vi-VN')}đ<CopyButton text={qr.amount} label="số tiền" /></dd></div>
            {/* Tỷ giá đã chốt cho mã này (7 ngày): chuyển đúng số tiền thì nhận đúng số credit này. */}
            {qr.credit > 0 && <div><dt className="text-muted">Nhận</dt><dd className="font-semibold">{qr.credit.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} credit <span className="font-normal text-muted">(chuyển đúng số tiền)</span></dd></div>}
            <div><dt className="text-muted">Nội dung (bắt buộc)</dt><dd className="font-mono text-lg font-bold text-accent-dark">{qr.code}<CopyButton text={qr.code} label="nội dung chuyển khoản" /></dd></div>
          </dl>
          {other > 0 && !expired && (
            <p className="mt-3 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800" role="status">Vừa nhận khoản nạp khác: +{balance(other)} (không đúng số tiền của mã này). Số dư đã cập nhật.</p>
          )}
          {expired ? (
            <p className="mt-3 text-sm text-amber-800" role="alert">Phiên đăng nhập đã hết nên không theo dõi được tiền về. Nếu đã chuyển khoản, đừng chuyển lần nữa: <a href="/login" className="font-medium underline">đăng nhập lại</a> để xem số dư.</p>
          ) : (
            <p className="flex items-center gap-2 pt-3 text-xs text-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />Đang chờ tiền về…</p>
          )}
          {longWait && !expired && (
            <p className="mt-2 text-xs text-amber-800">Chưa thấy tiền về sau 10 phút. Nếu đã chuyển khoản, đừng chuyển lần nữa: kiểm tra đúng nội dung <b>{qr.code}</b> rồi liên hệ quản trị viên kèm ảnh giao dịch.</p>
          )}
          <button type="button" onClick={() => setQr(null)} className="mt-1 inline-flex min-h-11 items-center text-xs text-muted underline">Đổi số tiền</button>
          </div>
        </div>
      )}
    </div>
  );
}

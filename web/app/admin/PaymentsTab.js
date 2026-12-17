'use client';
import { useEffect, useState } from 'react';
import { credit, num, dt } from '@/components/format';
import Pager from '@/components/Pager';
import { api, KpiRow, Chips, Panel, Dot, ErrorBox, vnd } from './ui';

const ST = { matched: ['Đã cộng', 'bg-emerald-50 text-emerald-700'], unmatched: ['Chờ gán', 'bg-amber-50 text-amber-800'], ignored: ['Bỏ qua', 'bg-slate-100 text-slate-600'] };

export default function PaymentsTab() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0); // tăng để tải lại trang đang xem (sau khi gán, hoặc bấm Thử lại)
  useEffect(() => { setPage(1); }, [status]);
  useEffect(() => {
    let alive = true; // chuyển trang trong lúc đang tải: bỏ phản hồi của trang cũ
    setErr('');
    api(`/api/admin/payments?status=${status}&page=${page}&size=50`)
      .then(r => { if (alive) setD(r); })
      .catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [status, page, tick]);

  const [assigning, setAssigning] = useState(null); // id giao dịch đang mở ô gán
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function assign(p) {
    const e = email.trim();
    if (!e || busy) return;
    if (!confirm(`Gán ${vnd(p.amount_vnd)} cho ${e}?`)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api('/api/admin/payments', { method: 'POST', body: { id: p.id, email: e } });
      setMsg({ ok: true, text: `Đã cộng ${credit(r.credit_micro)} credit cho ${e}.` });
      setAssigning(null); setEmail(''); setTick(t => t + 1);
    } catch (er) { setMsg({ ok: false, text: er.message }); }
    setBusy(false);
  }

  const t = d?.totals;
  return (
    <div className="space-y-5">
      <KpiRow loading={!t} items={t ? [
        { label: 'Đã nhận (tất cả)', value: vnd(t.vnd), sub: `${num(t.n)} giao dịch đã cộng`, icon: '🏦', tone: 'accent' },
        { label: '30 ngày qua', value: vnd(t.month_vnd), sub: `${num(t.month_n)} giao dịch`, icon: '📅' },
        { label: 'Hôm nay', value: vnd(t.today_vnd), icon: '☀️' },
        { label: 'Credit đã cộng', value: credit(t.credit_micro, 2), sub: 'Từ chuyển khoản', icon: '💳' },
        { label: 'Chờ gán', value: num(t.unmatched), sub: t.unmatched ? 'Tiền vào chưa khớp mã: gán cho người dùng' : 'Không có', icon: '⏳', tone: t.unmatched ? 'warn' : 'default' },
      ] : []} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px] [&>*]:min-w-0">
        <div className="card overflow-hidden">
          <div className="border-b border-line p-4">
            <Chips label="Lọc giao dịch" value={status} onChange={setStatus} options={[
              ['all', 'Tất cả', t?.all_n], ['unmatched', 'Chờ gán', t?.unmatched], ['matched', 'Đã cộng', t?.n], ['ignored', 'Bỏ qua', t?.ignored],
            ]} />
          </div>
          {err && <div className="p-4"><ErrorBox error={err} onRetry={() => setTick(x => x + 1)} /></div>}
          {msg && <p role="status" className={`border-b border-line px-4 py-2.5 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-paper text-left text-xs uppercase text-muted">
                <tr><th className="px-4 py-2">Thời gian</th><th className="px-4 py-2 text-right">Số tiền</th><th className="px-4 py-2">Nội dung chuyển khoản</th><th className="px-4 py-2">Người dùng</th><th className="px-4 py-2">Trạng thái</th></tr>
              </thead>
              <tbody>
                {!d && !err && Array.from({ length: 5 }, (_, k) => <tr key={k} className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-3/4" /></td></tr>)}
                {d?.payments.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-12 text-center text-muted">
                    <div className="text-3xl" aria-hidden>🧾</div>
                    <p className="mt-2">{status === 'all' ? 'Chưa có giao dịch nào. Khi SePay báo tiền vào, giao dịch hiện ở đây.' : 'Không có giao dịch ở mục này.'}</p>
                  </td></tr>
                )}
                {d?.payments.map(p => (
                  <tr key={p.id} className="border-t border-line align-top">
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{p.transaction_at || dt(p.created_at)}<div className="text-xs">{p.gateway} · {p.reference}</div></td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{vnd(p.amount_vnd)}</td>
                    <td className="max-w-[18rem] px-4 py-2.5 font-mono text-xs [overflow-wrap:anywhere]">{p.content}</td>
                    <td className="px-4 py-2.5">
                      {p.email ? <>{p.email}<div className="text-xs text-emerald-700">+{credit(p.credit_micro)} credit</div></> : '—'}
                      {p.note && <div className="text-xs text-muted">{p.note}</div>}
                      {assigning === p.id && (
                        <form onSubmit={e => { e.preventDefault(); assign(p); }} className="mt-2 flex gap-2">
                          <input autoFocus type="email" className="input min-h-9 py-1.5" placeholder="email@gmail.com" aria-label="Email người nhận" value={email} onChange={e => setEmail(e.target.value)} />
                          <button className="btn-accent min-h-9 py-1.5" disabled={busy || !email.trim()}>{busy ? '…' : 'Gán'}</button>
                          <button type="button" className="btn-ghost min-h-9 py-1.5" onClick={() => setAssigning(null)}>Huỷ</button>
                        </form>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span className={`badge ${(ST[p.status] || [])[1]}`}>{(ST[p.status] || [p.status])[0]}</span>
                      {/* "Bỏ qua" (sai tài khoản nhận, không phải tiền vào) không gán được: máy chủ cũng từ chối. */}
                      {p.status === 'unmatched' && assigning !== p.id && <button type="button" onClick={() => { setAssigning(p.id); setEmail(''); setMsg(null); }} className="ml-2 text-xs font-medium text-accent-dark underline">Gán cho user</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} size={50} total={d?.total || 0} onPage={setPage} className="border-t border-line px-4 py-3" />
        </div>

        <aside className="space-y-5">
          <SepayPanel d={d} />
          <Panel title="Cách cộng credit" desc="Tự động khi SePay đã cấu hình đủ.">
            <ol className="list-decimal space-y-1.5 pl-4 text-sm text-muted">
              <li>Khách tạo mã QR ở trang Credit; nội dung chuyển khoản có mã riêng của tài khoản.</li>
              <li>Tiền về, SePay gọi webhook; đúng mã thì credit được cộng theo tỷ giá đã chốt lúc tạo QR.</li>
              <li>Sai hoặc thiếu mã: giao dịch nằm ở <b>Chờ gán</b>, bấm "Gán cho user" và nhập email.</li>
            </ol>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function SepayPanel({ d }) {
  const [copied, setCopied] = useState(false);
  const s = d?.sepay;
  const ready = s?.webhook && s?.account;
  async function copy() {
    try { await navigator.clipboard.writeText(d.webhook); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { prompt('Sao chép địa chỉ này:', d.webhook); }
  }
  return (
    <Panel title="Kết nối SePay" right={s && <span className="flex items-center gap-1.5 text-xs font-medium"><Dot ok={ready} warn={!ready} />{ready ? 'Đang hoạt động' : 'Chưa đủ cấu hình'}</span>}>
      {!d ? <div className="skeleton h-16" /> : (
        <div className="space-y-3 text-sm">
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2"><Dot ok={s.webhook} /> Khoá webhook (SEPAY_WEBHOOK_KEY)</li>
            <li className="flex items-center gap-2"><Dot ok={s.account} /> Số tài khoản nhận (SEPAY_ACCOUNT_NUMBER){s.bank && <span className="text-muted">· {s.bank}</span>}</li>
          </ul>
          <div>
            <div className="label">Địa chỉ webhook</div>
            <div className="flex gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-paper px-3 py-2 text-xs">{d.webhook}</code>
              <button type="button" onClick={copy} className="btn-ghost min-h-9 shrink-0 px-3 py-1.5 text-xs">{copied ? 'Đã chép' : 'Sao chép'}</button>
            </div>
            <p className="mt-1 text-xs text-muted">Dán vào my.sepay.vn → Webhook, kiểu xác thực API Key.</p>
          </div>
          {!ready && <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">Chạy lại <code>setup-env.ps1</code> trên máy chủ, trả lời "y" ở câu SePay để điền các giá trị còn thiếu.</p>}
        </div>
      )}
    </Panel>
  );
}

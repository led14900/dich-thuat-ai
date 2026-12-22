'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { credit, balance, num, dt, LEDGER_KIND, jobHref } from '@/components/format';
import Pager from '@/components/Pager';
import { api, KpiRow, Chips, Panel, Avatar, ErrorBox, ago } from './ui';

const SORTS = [['new', 'Mới đăng ký'], ['login', 'Đăng nhập gần đây'], ['balance', 'Số dư cao'], ['spent', 'Tiêu nhiều']];

export default function UsersTab() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('new');
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState(null);
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [q, filter, sort]); // đổi điều kiện thì về trang 1
  const seq = useRef(0); // gõ nhanh: chỉ nhận kết quả của lần tìm mới nhất
  const load = useCallback(() => {
    const n = ++seq.current;
    return api(`/api/admin/users?q=${encodeURIComponent(q)}&filter=${filter}&sort=${sort}&page=${page}&size=50`)
      .then(r => { if (n === seq.current) { setD(r); setErr(''); } })
      .catch(e => { if (n === seq.current) setErr(e.message); });
  }, [q, filter, sort, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  // Sau khi cộng/trừ: tải lại theo bộ lọc và trang hiện tại, không theo hàm load cũ đã đóng gói tham số trước đó.
  const loadRef = useRef(load);
  loadRef.current = load;

  // Điện thoại/máy tính bảng: khung chi tiết nằm dưới bảng, chọn xong thì cuộn tới để thấy ngay.
  const detailRef = useRef(null);
  useEffect(() => {
    if (sel?.id == null || !detailRef.current) return;
    if (window.matchMedia('(max-width: 1279px)').matches) detailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [sel?.id]);

  const t = d?.totals;
  return (
    <div className="space-y-5">
      <KpiRow loading={!t} items={t ? [
        { label: 'Người dùng', value: num(t.users), sub: `+${num(t.week)} trong 7 ngày`, icon: '👥', tone: 'accent' },
        { label: 'Đăng nhập 7 ngày', value: num(t.active_week), sub: t.users ? `${Math.round(t.active_week / t.users * 100)}% tổng số` : '', icon: '🟢' },
        { label: 'Credit khách đang giữ', value: balance(t.balance_micro, { unit: false }), sub: `${num(t.with_balance)} người còn số dư`, icon: '💳' },
        { label: 'Đã tiêu (tất cả)', value: `${credit(t.spent_micro, 2)} cr`, sub: 'Chi phí AI đã trừ của khách', icon: '📈' },
        { label: 'Âm credit / bị khoá', value: `${num(t.negative)} / ${num(t.blocked)}`, sub: 'Cần xem lại', icon: '⚠️', tone: t.negative || t.blocked ? 'warn' : 'default' },
      ] : []} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px] [&>*]:min-w-0">
        <div className="card overflow-hidden">
          <div className="border-b border-line p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input className="input min-w-0 flex-1 basis-full sm:max-w-xs sm:basis-auto" type="search" aria-label="Tìm người dùng theo email hoặc tên" placeholder="Tìm email / tên…" value={q} onChange={e => setQ(e.target.value)} />
              <Chips label="Lọc người dùng" value={filter} onChange={setFilter} options={[
              ['all', 'Tất cả', t?.users], ['balance', 'Còn số dư', t?.with_balance], ['new', 'Mới 7 ngày', t?.week],
              ['negative', 'Âm credit', t?.negative], ['blocked', 'Bị khoá', t?.blocked],
            ]} />
              <label className="ml-auto flex items-center gap-2 text-sm text-muted">Sắp xếp
                <select value={sort} onChange={e => setSort(e.target.value)} className="input w-auto py-1.5">
                  {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
          </div>
          {err && <div className="p-4"><ErrorBox error={err} onRetry={load} /></div>}
          {/* Điện thoại: mỗi người một thẻ; bấm để mở chi tiết như bấm dòng trong bảng. */}
          <ul className="divide-y divide-line sm:hidden">
            {!d && !err && Array.from({ length: 6 }, (_, k) => <li key={k} className="p-4"><div className="skeleton h-12" /></li>)}
            {d?.users.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted">Không có người dùng nào khớp.</li>}
            {d?.users.map(u => (
              <li key={u.id}>
                <button type="button" onClick={() => setSel(u)} aria-current={sel?.id === u.id ? 'true' : undefined}
                  className={`flex w-full items-start gap-3 p-4 text-left text-sm ${sel?.id === u.id ? 'bg-accent/5' : ''}`}>
                  <Avatar email={u.email} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-3">
                      <span className="truncate font-medium">{u.email}</span>
                      <span className={`shrink-0 font-semibold tabular-nums ${u.balance_micro < 0 ? 'text-red-600' : ''}`}>{balance(u.balance_micro)}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{u.name || '—'} · tham gia {dt(u.created_at)}{u.is_blocked ? <span className="badge ml-2 bg-red-50 text-red-700">khoá</span> : null}</span>
                    <span className="mt-0.5 block text-xs text-muted">Đã tiêu {credit(u.spent_micro)} · {num(u.jobs)} job · {u.last_login_at ? `đăng nhập ${ago(u.last_login_at)}` : 'chưa đăng nhập lại'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead className="bg-paper text-left text-xs uppercase text-muted">
                <tr><th className="px-4 py-2">Người dùng</th><th className="whitespace-nowrap px-4 py-2 text-right">Số dư</th><th className="px-4 py-2 text-right">Đã tiêu</th><th className="hidden px-4 py-2 text-right md:table-cell">Job</th><th className="hidden px-4 py-2 lg:table-cell">Hoạt động</th></tr>
              </thead>
              <tbody>
                {!d && !err && Array.from({ length: 6 }, (_, k) => <tr key={k} className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-2/3" /></td></tr>)}
                {d?.users.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-muted">Không có người dùng nào khớp.</td></tr>}
                {d?.users.map(u => (
                  <tr key={u.id} onClick={() => setSel(u)} tabIndex={0} aria-current={sel?.id === u.id ? 'true' : undefined}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(u); } }}
                    className={`cursor-pointer border-t border-line hover:bg-paper focus-visible:outline-2 focus-visible:outline-accent ${sel?.id === u.id ? 'bg-accent/5' : ''}`}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <Avatar email={u.email} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{u.email}{u.is_blocked ? <span className="badge ml-2 bg-red-50 text-red-700">khoá</span> : null}</div>
                          <div className="truncate text-xs text-muted">{u.name || '—'} · tham gia {dt(u.created_at)}</div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${u.balance_micro < 0 ? 'text-red-600' : ''}`}>{balance(u.balance_micro, { unit: false })}</td>
                    <td className="px-4 py-2.5 text-right text-muted tabular-nums">{credit(u.spent_micro)}</td>
                    <td className="hidden px-4 py-2.5 text-right tabular-nums md:table-cell">{u.jobs}</td>
                    <td className="hidden px-4 py-2.5 text-xs text-muted lg:table-cell">{u.last_login_at ? `Đăng nhập ${ago(u.last_login_at)}` : 'Chưa đăng nhập lại'}{u.last_job_at && <div>Dịch {ago(u.last_job_at)}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} size={50} total={d?.total || 0} onPage={setPage} className="border-t border-line px-4 py-3" />
        </div>

        <div ref={detailRef} className="scroll-mt-20 space-y-5">
          {sel
            ? <UserDetail key={sel.id} user={sel} onClose={() => setSel(null)} onChange={(nu) => { loadRef.current(); setSel(prev => (prev?.id === nu.id ? { ...prev, ...nu } : prev)); }} />
            : <TopUsers onPick={setSel} />}
        </div>
      </div>
    </div>
  );
}

/** Khi chưa chọn ai: gợi ý thao tác và 5 người tiêu nhiều nhất (bấm để mở). */
function TopUsers({ onPick }) {
  const [top, setTop] = useState(null);
  useEffect(() => { api('/api/admin/users?sort=spent&size=5').then(r => setTop(r.users)).catch(() => setTop([])); }, []);
  return (
    <>
      <Panel title="Chọn một người dùng" desc="Bấm vào một dòng để xem sổ cái, cộng/trừ credit hoặc khoá tài khoản.">
        <ul className="space-y-2 text-sm text-muted">
          <li>• Khách chuyển khoản nhưng không ghi đúng mã: cộng tay ở đây, ghi chú số tiền và ngày.</li>
          <li>• Mỗi lần cộng/trừ có mã thao tác riêng: lỡ bấm lại khi mạng lỗi cũng không cộng hai lần.</li>
        </ul>
      </Panel>
      <Panel title="Tiêu nhiều nhất" desc="Tổng chi phí AI đã trừ, mọi thời gian.">
        {!top && <div className="space-y-2"><div className="skeleton h-9" /><div className="skeleton h-9" /><div className="skeleton h-9" /></div>}
        {top?.length === 0 && <p className="text-sm text-muted">Chưa có ai dịch.</p>}
        <ul className="divide-y divide-line">
          {top?.filter(u => u.spent_micro > 0).map((u, k) => (
            <li key={u.id}>
              <button type="button" onClick={() => onPick(u)} className="flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-paper">
                <span className="w-4 text-xs text-muted">{k + 1}</span><Avatar email={u.email} className="h-8 w-8 text-xs" />
                <span className="min-w-0 flex-1 truncate text-sm">{u.email}</span>
                <span className="text-sm font-semibold tabular-nums">{credit(u.spent_micro, 2)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

const QUICK = [5, 10, 20, 50, 100];

function UserDetail({ user, onChange, onClose }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [ledger, setLedger] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [ledgerErr, setLedgerErr] = useState('');
  const opRef = useRef(null);
  const [lpage, setLpage] = useState(1);
  const [ltotal, setLtotal] = useState(0);
  const [lloaded, setLloaded] = useState(false);
  const lseq = useRef(0); // chuyển trang sổ cái nhanh: chỉ nhận phản hồi mới nhất
  const loadLedger = useCallback(() => {
    const n = ++lseq.current;
    return api(`/api/admin/users/${user.id}?page=${lpage}&size=20`)
      .then(d => { if (n === lseq.current) { setLedger(d.ledger || []); setLtotal(d.total || 0); setLedgerErr(''); setLloaded(true); } })
      .catch(e => { if (n === lseq.current) setLedgerErr(e.message); });
  }, [user.id, lpage]);
  useEffect(() => { loadLedger(); }, [loadLedger]);

  async function adjust(sign) {
    const v = Number(String(amount).trim().replace(',', '.'));
    if (!Number.isFinite(v) || !(v > 0)) { setMsg({ ok: false, text: 'Nhập số credit lớn hơn 0.' }); return; }
    if (!confirm(`${sign > 0 ? 'Cộng' : 'Trừ'} ${v} credit cho ${user.email}?`)) return;
    // Cùng một thao tác (lỗi mạng rồi bấm lại) giữ nguyên mã: máy chủ không cộng/trừ hai lần.
    const key = `${user.id}|${sign * v}|${note}`;
    if (!opRef.current || opRef.current.key !== key) {
      opRef.current = { key, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
    }
    setBusy(true); setMsg(null);
    try {
      const r = await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action: 'adjust', credit: sign * v, note, opId: opRef.current.id } });
      opRef.current = null;
      setAmount(''); setNote('');
      setMsg({ ok: true, text: `Đã ${sign > 0 ? 'cộng' : 'trừ'} ${v} credit. Số dư mới: ${balance(r.balance_micro)}.` });
      onChange({ id: user.id, balance_micro: r.balance_micro });
      // Dòng vừa tạo nằm ở trang 1 của sổ cái.
      if (lpage !== 1) setLpage(1); else loadLedger();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  async function toggleBlock() {
    const action = user.is_blocked ? 'unblock' : 'block';
    if (!confirm(`${action === 'block' ? 'Khoá' : 'Mở khoá'} ${user.email}?`)) return;
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'POST', body: { action } });
      onChange({ id: user.id, is_blocked: action === 'block' ? 1 : 0 }); // chỉ đổi khi máy chủ đã nhận
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  return (
    <div className="card h-fit overflow-hidden">
      <div className="flex items-start gap-3 border-b border-line bg-gradient-to-r from-accent/10 to-transparent p-5">
        <Avatar email={user.email} className="h-11 w-11 text-base" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{user.email}</div>
          <div className="text-xs text-muted">{user.name || '—'}{user.is_blocked ? <span className="badge ml-2 bg-red-50 text-red-700">đang khoá</span> : null}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-white">✕</button>
      </div>
      <div className="p-5">
        <div className={`text-3xl font-bold tabular-nums ${user.balance_micro < 0 ? 'text-red-600' : 'text-accent-dark'}`}>{balance(user.balance_micro, { unit: false })} <span className="text-sm font-normal text-muted">credit</span></div>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-paper p-2.5"><dt className="text-muted">Đã tiêu</dt><dd className="mt-0.5 font-semibold tabular-nums">{credit(user.spent_micro, 2)} cr</dd></div>
          <div className="rounded-lg bg-paper p-2.5"><dt className="text-muted">Tài liệu đã dịch</dt><dd className="mt-0.5 font-semibold">{num(user.jobs)}</dd></div>
          <div className="rounded-lg bg-paper p-2.5"><dt className="text-muted">Tham gia</dt><dd className="mt-0.5 font-semibold">{dt(user.created_at)}</dd></div>
          <div className="rounded-lg bg-paper p-2.5"><dt className="text-muted">Đăng nhập</dt><dd className="mt-0.5 font-semibold">{user.last_login_at ? ago(user.last_login_at) : '—'}</dd></div>
        </dl>

        <h3 className="mt-5 text-sm font-semibold">Cộng / trừ credit</h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {QUICK.map(v => <button key={v} type="button" onClick={() => setAmount(String(v))} className={`min-h-8 rounded-full border px-3 text-xs ${amount === String(v) ? 'border-accent bg-accent/10 text-accent-deep' : 'border-line hover:border-ink/40'}`}>{v}</button>)}
        </div>
        <div className="mt-2 space-y-2">
          <input className="input" inputMode="decimal" aria-label="Số credit cộng hoặc trừ" placeholder="Số credit, VD 10" value={amount} onChange={e => setAmount(e.target.value)} />
          <input className="input" aria-label="Ghi chú giao dịch" placeholder="Ghi chú, VD CK 260.000đ ngày 16/12" value={note} onChange={e => setNote(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => adjust(1)} className="btn-accent flex-1">+ Cộng</button>
            <button type="button" disabled={busy} onClick={() => adjust(-1)} className="btn-ghost flex-1">− Trừ</button>
          </div>
          {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
          <button type="button" disabled={busy} onClick={toggleBlock} className={`w-full rounded-lg border px-3 py-2 text-xs font-medium ${user.is_blocked ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-red-200 text-red-600 hover:bg-red-50'}`}>{user.is_blocked ? 'Mở khoá tài khoản' : 'Khoá tài khoản'}</button>
        </div>

        <h3 className="mt-6 text-sm font-semibold">Sổ cái</h3>
        {ledgerErr && <p className="mt-2 text-xs text-red-600">{ledgerErr} <button type="button" onClick={loadLedger} className="underline">Thử lại</button></p>}
        {!lloaded && !ledgerErr && <p className="mt-2 text-xs text-muted">Đang tải…</p>}
        {lloaded && ledger.length === 0 && <p className="mt-2 text-xs text-muted">Chưa có giao dịch.</p>}
        <ul className="mt-2 max-h-96 divide-y divide-line overflow-y-auto text-xs">
          {ledger.map(l => (
            <li key={l.id} className="flex justify-between gap-2 py-2">
              {l.kind === 'charge' ? (
                <span className="min-w-0">
                  <span className="font-medium">{l.job_kind === 'video' ? 'Phí lồng tiếng' : 'Phí dịch'}</span> <span className="text-muted">{dt(l.created_at)}</span>
                  <Link href={jobHref(l.job_id, l.job_kind)} className="block truncate text-accent-dark underline">{l.file_name || `Job #${l.job_id}`}</Link>
                  <div className="text-muted">
                    {l.units_charged}{l.units_total ? `/${l.units_total}` : ''} {l.job_kind === 'pdf' ? 'trang' : 'phần'} · {num(l.input_tokens)} token vào, {num(l.output_tokens)} token ra{l.estimated ? ' · có phần ước tính' : ''}
                  </div>
                </span>
              ) : (
                <span><span className="font-medium">{LEDGER_KIND[l.kind] || l.kind}</span> <span className="text-muted">{dt(l.created_at)}</span>{l.note && <div className="text-muted">{l.note}</div>}{l.created_by && <div className="text-muted">bởi {l.created_by}</div>}</span>
              )}
              <span className={`whitespace-nowrap font-semibold ${l.amount_micro < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{l.amount_micro > 0 ? '+' : ''}{credit(l.amount_micro)}</span>
            </li>
          ))}
        </ul>
        <Pager page={lpage} size={20} total={ltotal} onPage={setLpage} compact className="mt-2 border-t border-line pt-2" />
      </div>
    </div>
  );
}

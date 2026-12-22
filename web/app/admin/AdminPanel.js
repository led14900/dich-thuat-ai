'use client';
import { useEffect, useState, useId } from 'react';
import { credit, balance, num } from '@/components/format';
import { api, Dot, vnd, Switch } from './ui';
import UsersTab from './UsersTab';
import PaymentsTab from './PaymentsTab';
import ModelsTab from './ModelsTab';
import JobsTab from './JobsTab';
import CabinTab from './CabinTab';

export default function AdminPanel() {
  const [tab, setTab] = useState('users');
  const tabs = [['users', 'Người dùng'], ['payments', 'Nạp tiền'], ['models', 'Model & giá'], ['jobs', 'Job dịch'], ['cabin', 'Cabin'], ['settings', 'Cài đặt']];
  return (
    <main className="wrap py-6 sm:py-10">
      <h1 className="text-2xl font-bold">Quản trị</h1>
      {/* Một dòng, không xuống chữ; màn hình hẹp thì vuốt ngang. */}
      <div className="-mx-3 mt-5 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        <div className="inline-flex rounded-lg border border-line bg-white p-1 text-sm" role="group" aria-label="Mục quản trị">
          {tabs.map(([k, l]) => (
            <button type="button" key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={`min-h-10 shrink-0 whitespace-nowrap rounded-md px-3.5 font-medium sm:px-4 ${tab === k ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="mt-6">
        {tab === 'users' && <UsersTab />}
        {tab === 'payments' && <PaymentsTab />}
        {tab === 'models' && <ModelsTab />}
        {tab === 'jobs' && <JobsTab />}
        {tab === 'cabin' && <CabinTab />}
        {tab === 'settings' && <Settings />}
      </div>
    </main>
  );
}

// Cài đặt chia nhóm; mỗi ô: [khoá form, khoá cài đặt, nhãn, ghi chú, kiểu số].
const SETTING_GROUPS = [
  { title: 'Credit, giá bán & nạp tiền', desc: 'Giá khách trả cho 1 credit (= 1 USD chi phí AI), quà khi đăng ký và mã QR VietQR trên trang Credit.', cols: 2, fields: [
    ['bonus', 'signup_bonus_micro', 'Credit tặng khi đăng ký', 'Đặt 0 để tắt quà đăng ký.', 'decimal'],
    ['vnd', 'vnd_per_credit', 'Giá nạp (VNĐ / credit)', 'Số tiền khách chuyển để được 1 credit.', 'int'],
    ['market', 'market_vnd_per_usd', 'Giá USD thị trường (VNĐ)', 'Banner khuyến mại chỉ hiện khi giá nạp thấp hơn mức này. Không hiện số này cho khách.', 'int'],
    ['minvnd', 'topup_min_vnd', 'Nạp tối thiểu khi tạo QR (VNĐ)', 'Mức nhỏ nhất khi tạo mã QR. Khách chuyển ít hơn vẫn được cộng đúng số tiền.', 'int'],
  ] },
  { title: 'Giới hạn tài liệu', desc: 'Áp dụng cho mỗi lần tải file lên.', fields: [
    ['mb', 'max_upload_mb', 'Dung lượng file tối đa (MB)', '', 'int'],
    ['pages', 'max_pdf_pages', 'Số trang PDF tối đa', '', 'int'],
    ['ttl', 'result_ttl_hours', 'Giữ bản dịch chờ tải về (giờ)', 'Quá hạn mà người dùng chưa mở lại thì máy chủ xoá bản dịch.', 'int'],
  ] },
  { title: 'Lồng tiếng video', desc: 'Giá: USD / 1 triệu token.', fields: [
    ['vmin', 'video_max_minutes', 'Độ dài video tối đa (phút)', '', 'int'],
    ['vmb', 'video_max_upload_mb', 'Dung lượng tải lên tối đa (MB)', '', 'int'],
    ['vpart', 'video_part_seconds', 'Độ dài mỗi phần (giây)', '60–600 giây.', 'int'],
    ['vsep', 'video_separation', 'Tách nhạc nền', 'Chạy bằng CPU, chậm. Tắt khi máy quá tải.', 'bool'],
    ['vvn', 'video_vieneu', 'Giọng Việt - VieNeu', 'Cần VIENEU_URL. Giá như Giọng AI.', 'bool'],
    ['vvr', 'video_vieneu_respell', 'VieNeu: gợi ý cách đọc từ khó', 'AI phiên âm từ tiếng Anh, viết tắt.', 'bool'],
    ['vvc', 'video_vieneu_clone', 'VieNeu: giọng riêng (clone)', 'Khách ghi âm giọng mình, có xác nhận.', 'bool'],
    ['vttl', 'video_result_ttl_hours', 'Giữ kết quả chờ lưu (giờ)', 'Không ai mở thì xoá sau số giờ này (1–6).', 'int'],
    ['vtext', 'video_text_model', 'Model dịch phụ đề', '', 'text'],
    ['vtr', 'video_transcribe_model', 'Model chép lời', '', 'text'],
    ['vtts', 'video_tts_model', 'Model giọng AI', '', 'text'],
    ['vtrin', 'video_transcribe_input_price_per_m', 'Chép lời: giá vào', 'Âm thanh tính theo số token mỗi giây.', 'decimal'],
    ['vtrout', 'video_transcribe_output_price_per_m', 'Chép lời: giá ra', '', 'decimal'],
    ['vaps', 'video_audio_tokens_per_sec', 'Token âm thanh mỗi giây', '', 'decimal'],
    ['vttsin', 'video_tts_input_price_per_m', 'Giọng AI: giá vào (chữ)', '', 'decimal'],
    ['vttsout', 'video_tts_output_price_per_m', 'Giọng AI: giá ra (âm thanh)', '', 'decimal'],
    ['vmarkup', 'video_markup', 'Hệ số giá bán', '1 = bán đúng giá gốc.', 'decimal'],
  ] },
];
const ALL_FIELDS = SETTING_GROUPS.flatMap(g => g.fields);
// Khoảng hợp lệ (khớp app/api/admin/settings/route.js); ô khác chỉ cần ≥ 0.
const RANGE = {
  video_part_seconds: [60, 600], video_result_ttl_hours: [1, 6],
  video_transcribe_input_price_per_m: [0, 1000], video_transcribe_output_price_per_m: [0, 1000],
  video_tts_input_price_per_m: [0, 1000], video_tts_output_price_per_m: [0, 1000],
  video_audio_tokens_per_sec: [1, 1000], video_markup: [0.01, 100],
};
// Công tắc phụ thuộc VieNeu: VieNeu tắt thì làm mờ (giữ lựa chọn để bật lại).
const NEEDS_VIENEU = new Set(['vvr', 'vvc']);
// Nhận cả "0,5" lẫn "0.5"; chỉ số thập phân thường (không nhận 0x10, 1e-9).
const parseDec = (t) => { const v = String(t ?? '').trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN; };
// Chỉ nhận số nguyên, cho phép phân nhóm 3 chữ số ("150.000", "150 000"); "1,5" hay "24.5" là lỗi, không thành 15/245.
const parseInt3 = (t) => {
  const v = String(t ?? '').trim();
  return /^\d+$|^\d{1,3}(?:[.,\s]\d{3})+$/.test(v) ? Number(v.replace(/[\s.,]/g, '')) : NaN;
};

function Settings() {
  const id = useId();
  const [saved, setSaved] = useState(null);   // giá trị đang lưu trên máy chủ (chuỗi, để so "có thay đổi")
  const [f, setF] = useState(null);           // giá trị đang gõ
  const [err, setErr] = useState('');
  const [note, setNote] = useState(null);     // { ok, text } sau khi lưu
  const [saving, setSaving] = useState(false);
  const [ov, setOv] = useState(null);
  const [ovErr, setOvErr] = useState('');

  useEffect(() => {
    api('/api/admin/settings').then(d => {
      const st = d.settings;
      const init = Object.fromEntries(ALL_FIELDS.map(([k, key, , , type]) =>
        [k, key === 'signup_bonus_micro' ? String(Number(st[key]) / 1e6)
          : type === 'bool' ? (['0', 'false', ''].includes(String(st[key] ?? '')) ? '0' : '1')
          : String(st[key] ?? '')]));
      setSaved(init); setF(init);
    }).catch(e => setErr(e.message));
    api('/api/admin/overview').then(setOv).catch(e => setOvErr(e.message));
  }, []);

  if (err) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>;
  if (!f) return <p className="text-sm text-muted">Đang tải…</p>;

  const values = Object.fromEntries(ALL_FIELDS.map(([k, , , , type]) => [k, type === 'text' ? String(f[k]).trim() : type === 'decimal' ? parseDec(f[k]) : parseInt3(f[k])]));
  const outOfRange = (key, x) => RANGE[key] && (x < RANGE[key][0] || x > RANGE[key][1]);
  const invalid = new Set(ALL_FIELDS.filter(([k, key, , , type]) => String(f[k]).trim() === ''
    || (type !== 'text' && (!Number.isFinite(values[k]) || values[k] < 0 || outOfRange(key, values[k])))).map(([k]) => k));
  const dirty = ALL_FIELDS.some(([k]) => f[k] !== saved[k]);

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    if (invalid.size) {
      const first = ALL_FIELDS.find(([k]) => invalid.has(k));
      setNote({ ok: false, text: `"${first[2]}" chưa hợp lệ${RANGE[first[1]] ? ` (${RANGE[first[1]][0]}–${RANGE[first[1]][1]})` : ''}. Xem các ô đánh dấu đỏ.` });
      document.getElementById(`${id}-${first[0]}`)?.focus();
      return;
    }
    // Chỉ gửi ô đã đổi: không ghi đè cài đặt người khác vừa đổi ở phiên quản trị khác.
    const changed = ALL_FIELDS.filter(([k]) => f[k] !== saved[k]);
    const body = Object.fromEntries(changed.map(([k, key]) => [key, key === 'signup_bonus_micro' ? Math.round(values[k] * 1e6) : values[k]]));
    // Bản đã chuẩn hoá của đúng những gì gửi đi (VD bỏ khoảng trắng tên model).
    const sent = Object.fromEntries(changed.map(([k, , , , type]) => [k, type === 'text' ? values[k] : f[k]]));
    setSaving(true); setNote(null);
    try {
      await api('/api/admin/settings', { method: 'POST', body });
      setSaved((s) => ({ ...s, ...sent }));
      setF((x) => ({ ...x, ...sent }));
      setNote({ ok: true, text: 'Đã lưu cài đặt. Trang chủ và trang Credit dùng giá trị mới ngay.' });
    } catch (e2) { setNote({ ok: false, text: e2.message }); } finally { setSaving(false); }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
      <form onSubmit={save} className="space-y-5" noValidate>
        {SETTING_GROUPS.map(g => (
          <section key={g.title} className="card p-5 sm:p-6">
            <h2 className="font-semibold">{g.title}</h2>
            <p className="mt-0.5 text-sm text-muted">{g.desc}</p>
            {g.fields.some(x => x[4] === 'bool') && (
              <ul className="mt-4 divide-y divide-line rounded-lg border border-line">
                {g.fields.filter(x => x[4] === 'bool').map(([k, , label, hint]) => {
                  const off = NEEDS_VIENEU.has(k) && f.vvn === '0';
                  return (
                  <li key={k} className={`flex items-center justify-between gap-3 px-3 py-2.5 ${f[k] !== saved[k] ? 'bg-amber-50/60' : ''}`}>
                    <div className={`min-w-0 ${off ? 'opacity-60' : ''}`}>
                      <p className="text-sm font-medium">{label}</p>
                      <p id={`${id}-${k}-d`} className="text-xs text-muted">{off ? 'Cần bật Giọng Việt - VieNeu.' : hint}</p>
                    </div>
                    <Switch on={f[k] !== '0'} label={label} disabled={saving || off} describedBy={`${id}-${k}-d`}
                      onClick={() => { setF(x => ({ ...x, [k]: x[k] === '0' ? '1' : '0' })); setNote(null); }} />
                  </li>
                  );
                })}
              </ul>
            )}
            <div className={`mt-4 grid gap-4 sm:grid-cols-2 ${g.cols === 2 ? '' : 'xl:grid-cols-3'}`}>
              {g.fields.filter(x => x[4] !== 'bool').map(([k, , label, hint, type]) => (
                <div key={k}>
                  <label className="label" htmlFor={`${id}-${k}`}>{label}</label>
                  <input id={`${id}-${k}`} name={k} value={f[k]} readOnly={saving} onChange={e => { setF(x => ({ ...x, [k]: e.target.value })); setNote(null); }}
                    {...(type === 'text' ? { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } : {})}
                    inputMode={type === 'text' ? 'text' : type === 'decimal' ? 'decimal' : 'numeric'} aria-invalid={invalid.has(k) || undefined}
                    aria-describedby={hint ? `${id}-${k}-d` : undefined}
                    className={`input ${invalid.has(k) ? 'border-red-400 focus:border-red-500 focus:ring-red-200' : ''} ${f[k] !== saved[k] ? 'bg-amber-50/60' : ''}`} />
                  {hint && <p id={`${id}-${k}-d`} className="mt-1 text-xs text-muted">{hint}</p>}
                </div>
              ))}
            </div>
          </section>
        ))}
        {/* Thanh lưu bám đáy màn hình trên máy tính khi có thay đổi; điện thoại để trong dòng (đáy đã có thanh điều hướng). */}
        <div className={`card flex flex-wrap items-center gap-3 p-4 ${dirty ? 'md:sticky md:bottom-4 md:shadow-lg md:shadow-ink/10' : ''}`}>
          <button className="btn-primary" disabled={saving || !dirty}>{saving ? 'Đang lưu…' : 'Lưu cài đặt'}</button>
          {dirty && <button type="button" className="btn-ghost" disabled={saving} onClick={() => { setF(saved); setNote(null); }}>Hoàn tác</button>}
          <span role="status" className={`text-sm ${note ? (note.ok ? 'text-emerald-700' : 'text-red-600') : 'text-muted'}`}>
            {note ? note.text : dirty ? 'Có thay đổi chưa lưu (ô tô vàng).' : 'Chưa có thay đổi.'}
          </span>
        </div>
      </form>

      <aside className="space-y-5">
        <CustomerPreview v={values} invalid={invalid} cheapest={ov?.models?.cheapest} />
        <SystemOverview ov={ov} err={ovErr} />
      </aside>
    </div>
  );
}

/** Khách sẽ thấy gì với các giá trị đang gõ (chưa cần lưu). */
function CustomerPreview({ v, invalid, cheapest }) {
  const ok = (k) => !invalid.has(k);
  const perPage = cheapest?.pageMicro > 0 ? cheapest.pageMicro / 1e6 : 0;
  const rows = [];
  if (ok('vnd')) rows.push(['100 credit', vnd(100 * v.vnd)]);
  if (ok('vnd') && ok('market') && v.market > 0) {
    const off = Math.round((1 - v.vnd / v.market) * 100);
    rows.push(['So với giá USD thị trường', v.vnd < v.market ? <span className="text-emerald-700">rẻ hơn {off}% · banner khuyến mại hiện</span> : <span className="text-muted">không rẻ hơn · banner ẩn</span>]);
  }
  if (ok('bonus')) rows.push(['Quà đăng ký', v.bonus > 0
    ? <>{v.bonus.toLocaleString('vi-VN')} credit{ok('vnd') && <> ≈ {vnd(v.bonus * v.vnd)}</>}{perPage > 0 && <> · ~{Math.floor(v.bonus / perPage).toLocaleString('vi-VN')} trang</>}</>
    : <span className="text-muted">tắt</span>]);
  if (ok('minvnd') && ok('vnd') && v.vnd > 0) rows.push(['QR nhỏ nhất', `${vnd(v.minvnd)} → ${(v.minvnd / v.vnd).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} credit`]);
  if (perPage > 0 && ok('vnd')) rows.push([`1 trang (${cheapest.modelLabel})`, `~${credit(cheapest.pageMicro)} credit ≈ ${vnd(Math.max(1, perPage * v.vnd))}`]);
  if (ok('mb') && ok('pages')) rows.push(['Mỗi file', `tối đa ${v.mb} MB · ${v.pages.toLocaleString('vi-VN')} trang PDF`]);
  if (ok('ttl')) rows.push(['Bản dịch chờ tải', `${v.ttl} giờ trên máy chủ`]);
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-line bg-gradient-to-r from-accent/10 to-transparent px-5 py-3">
        <h2 className="font-semibold">Khách sẽ thấy</h2>
        <p className="text-xs text-muted">Tính theo số đang nhập, cập nhật khi bạn gõ.</p>
      </div>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, val]) => (
          <div key={k} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-5 py-2.5">
            <dt className="text-muted">{k}</dt><dd className="ml-auto text-right font-medium">{val}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-lg bg-paper p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-0.5 text-lg font-bold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Tình trạng hệ thống: số liệu 30 ngày, khoá API, SePay. */
function SystemOverview({ ov, err }) {
  if (err) return <p className="card p-4 text-sm text-red-600">Không tải được tổng quan: {err}</p>;
  if (!ov) return <div className="card space-y-2 p-5" aria-busy="true"><div className="skeleton h-4 w-1/3" /><div className="skeleton h-16 w-full" /><div className="skeleton h-16 w-full" /></div>;
  const u = ov.ai.usage;
  const usd2 = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return (
    <>
      <section className="card p-5">
        <h2 className="font-semibold">Tổng quan</h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <Stat label="Người dùng" value={num(ov.users.total)} sub={`+${num(ov.users.week)} trong 7 ngày${ov.users.blocked ? ` · ${ov.users.blocked} bị khoá` : ''}`} />
          <Stat label="Job đang chạy" value={num(ov.jobs.active)} sub={`${num(ov.jobs.today)} job hôm nay`} />
          <Stat label="Nạp 30 ngày" value={vnd(ov.payments.monthVnd)} sub={`${num(ov.payments.monthCount)} giao dịch${ov.payments.unmatched ? ` · ${ov.payments.unmatched} chờ gán` : ''}`} />
          <Stat label="Chi phí AI 30 ngày" value={`${credit(ov.jobs.monthCostMicro, 2)} cr`} sub={`${num(ov.jobs.monthUnits)} trang/phần · ${num(ov.jobs.month)} job`} />
          <Stat label="Credit khách đang giữ" value={balance(ov.users.balanceMicro, { unit: false })} />
          <Stat label="Model đang bật" value={`${num(ov.models.enabled)} / ${num(ov.models.total)}`} sub={`${num(ov.models.vision)} model đọc được ảnh`} />
        </div>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-semibold">Kết nối</h2>
        <ul className="mt-3 space-y-3">
          <li className="flex gap-2.5">
            <span className="mt-1.5"><Dot ok={ov.ai.keySet && !ov.ai.error} /></span>
            <div className="min-w-0">
              <div className="font-medium">Proxy AI <span className="font-normal text-muted">{ov.ai.host || 'chưa đặt AI_BASE_URL'}</span></div>
              {!ov.ai.keySet ? <p className="text-red-600">Chưa đặt AI_API_KEY trong web/.env.</p>
                : ov.ai.error ? <p className="text-red-600">{ov.ai.error}. Chạy lại setup-env.ps1 để đổi khoá.</p>
                : u ? <p className="text-muted">
                    {u.todayUsd != null && <>Hôm nay {usd2(u.todayUsd)}{u.todayRequests != null && <> ({num(u.todayRequests)} lượt)</>}</>}
                    {u.monthUsd != null && <> · tháng này {usd2(u.monthUsd)}</>}
                    {u.remainingUsd != null && <> · còn {usd2(u.remainingUsd)}</>}
                    {u.balanceUsd != null && <> · số dư {usd2(u.balanceUsd)}</>}
                  </p>
                : <p className="text-muted">Khoá hoạt động.</p>}
            </div>
          </li>
          <li className="flex gap-2.5">
            <span className="mt-1.5"><Dot ok={ov.sepay.webhook && ov.sepay.account} warn={!ov.sepay.webhook || !ov.sepay.account} /></span>
            <div className="min-w-0">
              <div className="font-medium">SePay <span className="font-normal text-muted">{ov.sepay.bank}</span></div>
              <p className="text-muted">
                {ov.sepay.webhook && ov.sepay.account ? 'Tự cộng credit khi tiền về.'
                  : !ov.sepay.webhook ? 'Chưa cấu hình: khách chưa tự nạp được, cộng credit tay ở tab Người dùng.'
                  : 'Thiếu số tài khoản: tiền về phải gán tay ở tab Nạp tiền.'}
              </p>
            </div>
          </li>
        </ul>
      </section>
    </>
  );
}

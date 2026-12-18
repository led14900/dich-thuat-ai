'use client';
/**
 * Tab quản trị Dịch Cabin trực tiếp (/admin → Cabin):
 * - Cài đặt bật/tắt, model, hệ số giá, giới hạn phiên và thời gian im lặng.
 * - Bảng các model Live từ nhà cung cấp kèm giá thật mỗi phút.
 * - Danh sách phiên đang chạy kèm nút Dừng ngay.
 * - Lịch sử phiên phân trang.
 */
import { useCallback, useEffect, useId, useState } from 'react';
import { credit, dt, num, usd } from '@/components/format';
import Pager from '@/components/Pager';
import {
  fetchCabinJson,
  formatDuration,
  langLabel,
  sourceLabel,
  endReasonInfo,
} from '@/components/cabin/cabinApi';
import { KpiRow, Panel, ErrorBox, ago } from './ui';

const PAGE_SIZE = 20;

const SETTING_FIELDS = [
  ['cabin_markup', 'Hệ số giá (markup)', 'Nhân với giá USD/phút của nhà cung cấp. Mặc định 1.', 'decimal'],
  ['cabin_max_minutes', 'Thời lượng tối đa / phiên (phút)', 'Giới hạn của nhà cung cấp là 60 phút.', 'int'],
  ['cabin_max_sessions', 'Số phiên đồng thời toàn hệ thống', 'Giới hạn băng thông và số luồng chạy cùng lúc.', 'int'],
  ['cabin_max_sessions_per_user', 'Số phiên đồng thời / người dùng', 'Mặc định 1 phiên mỗi tài khoản.', 'int'],
  ['cabin_idle_seconds', 'Tự dừng khi im lặng (giây)', 'Không nhận âm thanh quá ngưỡng này thì đóng phiên.', 'int'],
];

const KIND_LABEL = {
  conversation: 'Hội thoại',
  transcribe: 'Chép lời',
};

const parseDec = (t) => Number(String(t ?? '').trim().replace(',', '.'));
const parseIntStrict = (t) => {
  const v = String(t ?? '').trim();
  return /^\d+$/.test(v) ? Number(v) : NaN;
};

function normalizeRecent(recent, fallbackSize = PAGE_SIZE) {
  if (!recent) return { rows: [], total: 0, size: fallbackSize };
  if (Array.isArray(recent)) return { rows: recent, total: recent.length, size: fallbackSize };
  const rows = recent.rows || recent.sessions || recent.items || [];
  return {
    rows,
    total: typeof recent.total === 'number' ? recent.total : rows.length,
    size: Number(recent.size) || fallbackSize,
  };
}

function normalizeModels(models) {
  if (Array.isArray(models)) return models;
  if (Array.isArray(models?.data)) return models.data;
  if (Array.isArray(models?.models)) return models.models;
  return [];
}

export default function CabinTab() {
  const id = useId();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(1);
  const [savedForm, setSavedForm] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [stoppingId, setStoppingId] = useState('');
  const [note, setNote] = useState(null);

  const load = useCallback(async (pageNum = page, syncForm = false) => {
    setErr('');
    try {
      const d = await fetchCabinJson(`/api/admin/cabin?page=${pageNum}&size=${PAGE_SIZE}`);
      setData(d);
      const st = d.settings || {};
      const nextForm = {
        cabin_enabled: String(st.cabin_enabled ?? '1') === '1' ? '1' : '0',
        cabin_model: String(st.cabin_model || 'google/gemini-live-1'),
        cabin_markup: String(st.cabin_markup ?? '1'),
        cabin_max_minutes: String(st.cabin_max_minutes ?? '60'),
        cabin_max_sessions: String(st.cabin_max_sessions ?? '3'),
        cabin_max_sessions_per_user: String(st.cabin_max_sessions_per_user ?? '1'),
        cabin_idle_seconds: String(st.cabin_idle_seconds ?? '120'),
        cabin_tab_pipeline: st.cabin_tab_pipeline === 'voice' ? 'voice' : 'subtitle',
        cabin_transcribe_model: String(st.cabin_transcribe_model || 'google/gemini-transcribe-live-1'),
        cabin_text_model: String(st.cabin_text_model || 'google/gemini-3.5-flash-lite'),
      };
      setSavedForm((prev) => (syncForm || !prev ? nextForm : prev));
      setForm((prev) => (syncForm || !prev ? nextForm : prev));
    } catch (e) {
      setErr(e?.message || 'Không tải được dữ liệu quản trị Dịch Cabin.');
    }
  }, [page]);

  useEffect(() => {
    load(page, false);
  }, [page, load]);

  const active = Array.isArray(data?.active) ? data.active : [];
  const models = normalizeModels(data?.models);
  const recent = normalizeRecent(data?.recent, PAGE_SIZE);

  // Tự làm mới mỗi 10 giây khi đang có phiên chạy để theo dõi thời lượng và chi phí.
  useEffect(() => {
    if (active.length === 0) return;
    const iv = setInterval(() => {
      if (!document.hidden) load(page, false);
    }, 10_000);
    return () => clearInterval(iv);
  }, [active.length, page, load]);

  const selectedModel = models.find((m) => m.id === (form?.cabin_model || data?.settings?.cabin_model));
  // Phiên dịch theo câu chạy trên model hội thoại.
  const translateModels = models.filter((m) => m.kind === 'conversation');
  // Âm thanh tab kiểu phụ đề trực tiếp: model chép lời (theo phút) + model chữ dịch từng đoạn (theo token).
  const transcribeModels = models.filter((m) => m.kind === 'transcribe');
  const textModels = Array.isArray(data?.text_models) ? data.text_models : [];
  const textTokens = data?.text_tokens_per_min || { input: 0, output: 0 };
  const transcribeModel = transcribeModels.find((m) => m.id === form?.cabin_transcribe_model);
  const textModel = textModels.find((m) => m.id === form?.cabin_text_model);
  const textUsdPerMin = textModel
    ? (textTokens.input * Number(textModel.input_price_per_m) + textTokens.output * Number(textModel.output_price_per_m)) / 1e6
    : 0;
  const subtitleOn = form?.cabin_tab_pipeline === 'subtitle';
  const markupVal = form ? parseDec(form.cabin_markup) : NaN;
  const pricePerMinMicro = selectedModel && Number.isFinite(markupVal) && markupVal > 0
    ? Math.round(Number(selectedModel.usd_per_minute || 0) * markupVal * 1e6)
    : 0;
  const tabPricePerMinMicro = subtitleOn && transcribeModel && textModel && Number.isFinite(markupVal) && markupVal > 0
    ? Math.round((Number(transcribeModel.usd_per_minute || 0) + textUsdPerMin) * markupVal * 1e6)
    : 0;

  const invalidKeys = new Set();
  if (form) {
    for (const [k, , , type] of SETTING_FIELDS) {
      const val = type === 'decimal' ? parseDec(form[k]) : parseIntStrict(form[k]);
      const minVal = k === 'cabin_markup' ? 0.01 : 1;
      if (!Number.isFinite(val) || val < minVal) invalidKeys.add(k);
    }
    if (!String(form.cabin_model || '').trim()) invalidKeys.add('cabin_model');
  }

  const dirty = !!(form && savedForm && Object.keys(form).some((k) => form[k] !== savedForm[k]));

  async function saveSettings(e) {
    e.preventDefault();
    if (!form || saving) return;
    if (invalidKeys.size > 0) {
      setNote({ ok: false, text: 'Có ô nhập chưa hợp lệ (đánh dấu đỏ). Hãy kiểm tra lại.' });
      return;
    }
    setSaving(true);
    setNote(null);
    const body = {
      cabin_enabled: form.cabin_enabled === '1' ? '1' : '0',
      cabin_model: form.cabin_model.trim(),
      cabin_markup: String(parseDec(form.cabin_markup)),
      cabin_max_minutes: String(parseIntStrict(form.cabin_max_minutes)),
      cabin_max_sessions: String(parseIntStrict(form.cabin_max_sessions)),
      cabin_max_sessions_per_user: String(parseIntStrict(form.cabin_max_sessions_per_user)),
      cabin_idle_seconds: String(parseIntStrict(form.cabin_idle_seconds)),
      cabin_tab_pipeline: form.cabin_tab_pipeline,
      cabin_transcribe_model: form.cabin_transcribe_model.trim(),
      cabin_text_model: form.cabin_text_model.trim(),
    };
    try {
      await fetchCabinJson('/api/admin/cabin', { method: 'PUT', body });
      setSavedForm(body);
      setForm(body);
      setNote({ ok: true, text: 'Đã lưu cài đặt Dịch Cabin.' });
      load(page, true);
    } catch (e2) {
      setNote({ ok: false, text: e2?.message || 'Không lưu được cài đặt.' });
    } finally {
      setSaving(false);
    }
  }

  async function stopActiveSession(s) {
    if (stoppingId || !confirm(`Dừng ngay phiên Dịch Cabin "${s.id}" của ${s.email || `user #${s.user_id}`}?`)) {
      return;
    }
    setStoppingId(s.id);
    setNote(null);
    try {
      await fetchCabinJson(`/api/admin/cabin/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      setNote({ ok: true, text: `Đã gửi lệnh dừng phiên ${s.id}.` });
      await load(page, false);
    } catch (e) {
      setNote({ ok: false, text: e?.message || 'Không dừng được phiên.' });
    } finally {
      setStoppingId('');
    }
  }

  const enabledOn = (form?.cabin_enabled ?? data?.settings?.cabin_enabled) === '1';

  return (
    <div className="space-y-5" data-testid="admin-cabin-tab">
      <KpiRow
        loading={!data && !err}
        items={[
          {
            label: 'Trạng thái Cabin',
            value: enabledOn ? 'Đang bật' : 'Đang tắt',
            sub: enabledOn ? 'Người dùng mở được /app/cabin' : 'Tạm khoá mở phiên mới',
            icon: '🎙️',
            tone: enabledOn ? 'accent' : 'warn',
          },
          {
            label: 'Phiên đang chạy',
            value: `${num(active.length)} / ${num(form?.cabin_max_sessions || 3)}`,
            sub: active.length ? 'Tự làm mới mỗi 10 giây' : 'Chưa có phiên nào',
            icon: '📡',
          },
          {
            label: 'Giá thu khách / phút',
            value: pricePerMinMicro > 0 ? `${credit(pricePerMinMicro)} cr` : '—',
            sub: tabPricePerMinMicro > 0
              ? `Micro. Âm thanh tab: ${credit(tabPricePerMinMicro)} cr`
              : selectedModel ? `Gốc ${usd(selectedModel.usd_per_minute)}/phút` : 'Chưa có giá model',
            icon: '🏷️',
          },
          {
            label: 'Model phiên dịch',
            value: num(translateModels.length),
            sub: 'Model Live hội thoại dùng được',
            icon: '🧠',
          },
          {
            label: 'Tổng phiên lịch sử',
            value: num(recent.total),
            sub: 'Siêu dữ liệu phiên (không lưu lời nói)',
            icon: '🗂️',
          },
        ]}
      />

      {err && <ErrorBox error={err} onRetry={() => load(page, true)} />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px] [&>*]:min-w-0">
        {/* Cột trái: Phiên đang chạy + Lịch sử phân trang + Bảng model Live */}
        <div className="space-y-5">
          {/* Phiên đang chạy */}
          <section className="card overflow-hidden" aria-label="Phiên Dịch Cabin đang chạy">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
              <div>
                <h2 className="font-semibold text-ink">Phiên đang chạy ({active.length})</h2>
                <p className="text-xs text-muted">Quản trị có thể dừng khẩn cấp phiên đang hoạt động; phần giây chưa dùng của phút cuối sẽ được hoàn.</p>
              </div>
              <button type="button" onClick={() => load(page, false)} className="btn-ghost min-h-9 px-3 text-xs">
                Làm mới
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-paper text-left text-xs uppercase text-muted">
                  <tr>
                    <th className="px-4 py-2">Phiên · Người dùng</th>
                    <th className="px-4 py-2">Ngôn ngữ · Nguồn</th>
                    <th className="px-4 py-2 text-right">Thời lượng</th>
                    <th className="px-4 py-2 text-right">Đã trừ</th>
                    <th className="px-4 py-2 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {!data && !err && (
                    <tr className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-2/3" /></td></tr>
                  )}
                  {data && active.length === 0 && (
                    <tr className="border-t border-line">
                      <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">Hiện không có phiên Dịch Cabin nào đang chạy.</td>
                    </tr>
                  )}
                  {active.map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-ink">{s.email || `User #${s.user_id}`}</div>
                        <div className="font-mono text-xs text-muted">{s.id} · {ago(s.started_at)}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <div className="font-medium text-ink">{langLabel(s.target_lang)}</div>
                        <div className="text-muted">{sourceLabel(s.source)} · {s.model}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatDuration(s.seconds)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{credit(s.charged_micro)} cr</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={stoppingId === s.id}
                          onClick={() => stopActiveSession(s)}
                          data-testid={`admin-stop-session-${s.id}`}
                          className="min-h-9 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          {stoppingId === s.id ? 'Đang dừng…' : 'Dừng'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Bảng model Live và giá thật */}
          <section className="card overflow-hidden" aria-label="Danh sách model Live">
            <div className="border-b border-line px-5 py-3.5">
              <h2 className="font-semibold text-ink">Model Live và giá nhà cung cấp</h2>
              <p className="text-xs text-muted">Model Live dùng được cho Cabin (hội thoại cho micro, chép lời cho phụ đề âm thanh tab), lấy từ ProxyAI (cache 10 phút). Giá khách trả = USD/phút × hệ số giá.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-paper text-left text-xs uppercase text-muted">
                  <tr>
                    <th className="px-4 py-2">Model</th>
                    <th className="px-4 py-2">Loại</th>
                    <th className="px-4 py-2 text-right">Giá gốc ($/phút)</th>
                    <th className="px-4 py-2 text-right">Giá thu (cr/phút)</th>
                    <th className="hidden px-4 py-2 text-right sm:table-cell">Tuỳ chọn</th>
                  </tr>
                </thead>
                <tbody>
                  {!data && !err && (
                    <tr className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-2/3" /></td></tr>
                  )}
                  {data && models.length === 0 && (
                    <tr className="border-t border-line">
                      <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">
                        Chưa lấy được danh sách model Live từ ProxyAI.
                      </td>
                    </tr>
                  )}
                  {models.map((m) => {
                    const isCurrent = m.id === (form?.cabin_model || data?.settings?.cabin_model)
                      || (subtitleOn && m.id === form?.cabin_transcribe_model);
                    const usdMin = Number(m.usd_per_minute || 0);
                    const customerMicro = Number.isFinite(markupVal) && markupVal > 0
                      ? Math.round(usdMin * markupVal * 1e6)
                      : Math.round(usdMin * 1e6);
                    const voicesCount = m.voices || 0;
                    return (
                      <tr key={m.id} className={`border-t border-line ${isCurrent ? 'bg-accent/5' : ''}`}>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-ink">{m.id}</span>
                            {isCurrent && <span className="badge bg-accent/15 text-accent-deep">đang chọn</span>}
                            {(m.stage || m.status) && (m.stage || m.status) !== 'STABLE' && (
                              <span className="badge bg-amber-50 text-amber-800">{(m.stage || m.status)}</span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted">{KIND_LABEL[m.kind] || m.kind || '—'}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{usdMin > 0 ? usd(usdMin) : 'chưa có giá'}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{usdMin > 0 ? credit(customerMicro) : '—'}</td>
                        <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-xs text-muted sm:table-cell">
                          {voicesCount ? `${voicesCount} giọng` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Lịch sử phiên phân trang */}
          <section className="card overflow-hidden" aria-label="Lịch sử phiên Dịch Cabin">
            <div className="border-b border-line px-5 py-3.5">
              <h2 className="font-semibold text-ink">Lịch sử phiên gần đây</h2>
              <p className="text-xs text-muted">Chỉ lưu thông số thời lượng và credit, không lưu lời nói của người dùng.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-paper text-left text-xs uppercase text-muted">
                  <tr>
                    <th className="px-4 py-2">Người dùng · Phiên</th>
                    <th className="px-4 py-2">Đích · Nguồn</th>
                    <th className="px-4 py-2 text-right">Thời lượng</th>
                    <th className="px-4 py-2 text-right">Credit</th>
                    <th className="px-4 py-2">Kết thúc</th>
                  </tr>
                </thead>
                <tbody>
                  {!data && !err && (
                    <tr className="border-t border-line"><td colSpan={5} className="px-4 py-3"><div className="skeleton h-4 w-3/4" /></td></tr>
                  )}
                  {data && recent.rows.length === 0 && (
                    <tr className="border-t border-line">
                      <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">Chưa có phiên Dịch Cabin nào trong lịch sử.</td>
                    </tr>
                  )}
                  {recent.rows.map((r) => {
                    const [reasonText, reasonCls] = endReasonInfo(r.end_reason);
                    return (
                      <tr key={r.id} className="border-t border-line">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-ink">{r.email || `User #${r.user_id}`}</div>
                          <div className="text-xs text-muted">{dt(r.started_at)}</div>
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <div className="font-medium text-ink">{langLabel(r.target_lang)}</div>
                          <div className="text-muted">{sourceLabel(r.source)}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatDuration(r.seconds)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{credit(r.charged_micro)}</td>
                        <td className="px-4 py-2.5"><span className={`badge ${reasonCls}`}>{reasonText}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager
              page={page}
              size={recent.size}
              total={recent.total}
              onPage={setPage}
              className="border-t border-line px-4 py-3"
            />
          </section>
        </div>

        {/* Cột phải: Form cài đặt Cabin */}
        <aside className="space-y-5">
          <Panel title="Cài đặt Dịch Cabin" desc="Áp dụng ngay cho các phiên mở mới.">
            {!form ? (
              <div className="space-y-2"><div className="skeleton h-9 w-full" /><div className="skeleton h-9 w-full" /><div className="skeleton h-9 w-full" /></div>
            ) : (
              <form onSubmit={saveSettings} className="space-y-4" noValidate>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper/60 px-3 py-2.5">
                  <div>
                    <div className="text-sm font-semibold text-ink">Bật tính năng Dịch Cabin</div>
                    <div className="text-xs text-muted">Tắt thì người dùng không thể mở phiên mới.</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.cabin_enabled === '1'}
                    aria-label="Bật tính năng Dịch Cabin"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, cabin_enabled: prev.cabin_enabled === '1' ? '0' : '1' }));
                      setNote(null);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${form.cabin_enabled === '1' ? 'bg-accent-dark' : 'bg-slate-300'}`}
                  >
                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${form.cabin_enabled === '1' ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
                  </button>
                </div>

                <div>
                  <label htmlFor={`${id}-model`} className="label">Model phiên dịch (micro, có giọng đọc)</label>
                  {translateModels.length > 0 ? (
                    <select
                      id={`${id}-model`}
                      value={form.cabin_model}
                      onChange={(e) => { setForm((p) => ({ ...p, cabin_model: e.target.value })); setNote(null); }}
                      className={`input ${form.cabin_model !== savedForm?.cabin_model ? 'bg-amber-50/60' : ''}`}
                    >
                      {translateModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} ({usd(m.usd_per_minute)}/phút)
                        </option>
                      ))}
                      {!translateModels.some((m) => m.id === form.cabin_model) && (
                        <option value={form.cabin_model}>{form.cabin_model}</option>
                      )}
                    </select>
                  ) : (
                    <input
                      id={`${id}-model`}
                      value={form.cabin_model}
                      onChange={(e) => { setForm((p) => ({ ...p, cabin_model: e.target.value })); setNote(null); }}
                      className={`input font-mono ${invalidKeys.has('cabin_model') ? 'border-red-400' : ''}`}
                    />
                  )}
                </div>

                <div className="space-y-3 rounded-lg border border-line bg-paper/60 px-3 py-3">
                  <div>
                    <label htmlFor={`${id}-tab-pipeline`} className="label">Âm thanh tab (video, cuộc họp)</label>
                    <select
                      id={`${id}-tab-pipeline`}
                      value={form.cabin_tab_pipeline}
                      onChange={(e) => { setForm((p) => ({ ...p, cabin_tab_pipeline: e.target.value })); setNote(null); }}
                      className={`input ${form.cabin_tab_pipeline !== savedForm?.cabin_tab_pipeline ? 'bg-amber-50/60' : ''}`}
                    >
                      <option value="subtitle">Phụ đề trực tiếp (chép lời + dịch chữ)</option>
                      <option value="voice">Giọng đọc bằng model phiên dịch</option>
                    </select>
                    <p className="mt-1 text-xs text-muted">
                      Phụ đề trực tiếp hợp với lời nói liền mạch: chữ ra ngay, không trễ dần. Kiểu giọng đọc dùng model phiên dịch ở trên và chỉ dịch kịp khi người nói có ngắt nghỉ.
                    </p>
                  </div>
                  {subtitleOn && (
                    <>
                      <div>
                        <label htmlFor={`${id}-transcribe`} className="label">Model chép lời</label>
                        <select
                          id={`${id}-transcribe`}
                          value={form.cabin_transcribe_model}
                          onChange={(e) => { setForm((p) => ({ ...p, cabin_transcribe_model: e.target.value })); setNote(null); }}
                          className={`input ${form.cabin_transcribe_model !== savedForm?.cabin_transcribe_model ? 'bg-amber-50/60' : ''}`}
                        >
                          {transcribeModels.map((m) => (
                            <option key={m.id} value={m.id}>{m.id} ({usd(m.usd_per_minute)}/phút)</option>
                          ))}
                          {!transcribeModel && <option value={form.cabin_transcribe_model}>{form.cabin_transcribe_model}</option>}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`${id}-text-model`} className="label">Model dịch chữ</label>
                        <select
                          id={`${id}-text-model`}
                          value={form.cabin_text_model}
                          onChange={(e) => { setForm((p) => ({ ...p, cabin_text_model: e.target.value })); setNote(null); }}
                          className={`input ${form.cabin_text_model !== savedForm?.cabin_text_model ? 'bg-amber-50/60' : ''}`}
                        >
                          {textModels.map((m) => (
                            <option key={m.id} value={m.id}>{m.label || m.id} ({usd(m.input_price_per_m)} / {usd(m.output_price_per_m)} mỗi 1M token)</option>
                          ))}
                          {!textModel && <option value={form.cabin_text_model}>{form.cabin_text_model}</option>}
                        </select>
                        <p className="mt-1 text-xs text-muted">
                          Nên chọn model nhanh nhất. Giá mỗi phút đã gồm sẵn {num(textTokens.input)} token vào và {num(textTokens.output)} token ra của model này.
                        </p>
                      </div>
                      <p className="text-xs text-ink">
                        {tabPricePerMinMicro > 0
                          ? <>Giá âm thanh tab: <b>{credit(tabPricePerMinMicro)} cr/phút</b> (chép lời {usd(transcribeModel.usd_per_minute)} + dịch chữ {usd(textUsdPerMin)}, nhân hệ số giá).</>
                          : 'Chưa đủ giá của model chép lời và model dịch chữ: âm thanh tab sẽ tạm chạy kiểu giọng đọc.'}
                      </p>
                    </>
                  )}
                </div>

                {SETTING_FIELDS.map(([k, label, hint, type]) => (
                  <div key={k}>
                    <label htmlFor={`${id}-${k}`} className="label">{label}</label>
                    <input
                      id={`${id}-${k}`}
                      value={form[k]}
                      inputMode={type === 'decimal' ? 'decimal' : 'numeric'}
                      aria-invalid={invalidKeys.has(k) || undefined}
                      onChange={(e) => { setForm((p) => ({ ...p, [k]: e.target.value })); setNote(null); }}
                      className={`input ${invalidKeys.has(k) ? 'border-red-400 focus:border-red-500' : ''} ${form[k] !== savedForm?.[k] ? 'bg-amber-50/60' : ''}`}
                    />
                    {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
                  </div>
                ))}

                {note && (
                  <p role="status" className={`rounded-lg p-2.5 text-xs ${note.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                    {note.text}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="submit" disabled={saving || !dirty} className="btn-primary flex-1">
                    {saving ? 'Đang lưu…' : 'Lưu cài đặt Cabin'}
                  </button>
                  {dirty && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => { setForm(savedForm); setNote(null); }}
                      className="btn-ghost"
                    >
                      Hoàn tác
                    </button>
                  )}
                </div>
              </form>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

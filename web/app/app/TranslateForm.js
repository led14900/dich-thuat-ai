'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { balance as fmtBalance, price, usd, MODE_LABEL } from '@/components/format';
import { IconUpload, IconFile, IconChevron, Spinner } from '@/components/Icons';
import { JOBS_CHANGED } from './JobList';

const MODELS_SHOWN = 4; // điện thoại: danh sách dài thì gập bớt

const ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,.webp,.txt,.md';
const ACCEPT_RE = /\.(pdf|docx|jpe?g|png|webp|txt|md)$/i;
const VISUAL_RE = /\.(pdf|jpe?g|png|webp)$/i;
const UPLOAD_TIMEOUT_MS = 15 * 60_000; // mạng di động yếu + file 50 MB vẫn đủ, nhưng không treo mãi
/** Mã yêu cầu ngẫu nhiên; randomUUID chỉ có trên HTTPS/localhost nên có phương án dự phòng. */
function newRequestId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const a = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('') + Date.now().toString(36);
}
const sizeLabel = (b) => (b < 1024 * 1024
  ? `${Math.max(1, Math.round(b / 1024)).toLocaleString('vi-VN')} KB`
  : `${(b / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} MB`);

export default function TranslateForm({ models, languages, templates, balance, maxMb }) {
  const uid = useId();
  const router = useRouter();
  const fileRef = useRef(null);
  const [tab, setTab] = useState('file');
  const [file, setFile] = useState(null);
  const [text, setText] = useState('');
  const [drag, setDrag] = useState(false);
  const [opts, setOpts] = useState({
    modelId: models[0]?.id || '',
    targetLang: 'Vietnamese',
    sourceLang: 'auto',
    mode: 'two-column',
    templateId: 'default',
  });
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState(null); // % đã tải lên
  const [allModels, setAllModels] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false); // khoá ngay lập tức: bấm/Enter liên tiếp trước khi nút kịp bị khoá không tạo 2 job
  const xhrRef = useRef(null);
  // Mã cho "lần gửi này": giữ nguyên khi bấm gửi lại sau lỗi mạng (máy chủ trả job đã tạo thay vì tạo job thứ hai),
  // đổi khi người dùng đổi file, văn bản hay tuỳ chọn (là một yêu cầu dịch mới).
  const requestId = useRef(null);
  useEffect(() => { requestId.current = null; }, [tab, file, text, opts]);

  // Rời trang khi đang tải lên: dừng gửi file.
  useEffect(() => () => xhrRef.current?.abort(), []);

  // Số dư là giá trị lúc tải trang: quay lại tab (VD vừa nạp ở tab khác) thì lấy lại từ máy chủ, tối đa 30 giây/lần.
  const lastRefresh = useRef(Date.now());
  useEffect(() => {
    const onFocus = () => {
      if (document.hidden || Date.now() - lastRefresh.current < 30_000) return;
      lastRefresh.current = Date.now();
      router.refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [router]);

  const set = (k) => (e) => setOpts(o => ({ ...o, [k]: e.target.value }));
  const model = models.find(m => m.id === opts.modelId);
  const isVisual = tab === 'file' && !!file && VISUAL_RE.test(file.name);
  // PDF/ảnh cần model đọc được ảnh: model không đọc được thì khoá lại.
  const usable = (m) => !isVisual || m.vision;
  const noVisionModel = isVisual && !models.some(m => m.vision);
  // Chuyên ngành chỉ dùng ở bước đọc PDF/ảnh: văn bản dán, Word, TXT, MD không dùng tới.
  const tplNotApplicable = tab === 'text' || (!!file && !isVisual);
  // Model đang chọn luôn hiện kể cả nằm ngoài nhóm đầu: đếm số model còn ẩn theo danh sách thật sự hiện ra.
  const visibleModels = models.filter((m, i) => allModels || i < MODELS_SHOWN || m.id === opts.modelId);
  const hiddenModels = models.length - visibleModels.length;

  // Đổi sang PDF/ảnh mà model đang chọn không đọc được ảnh: tự chọn model đọc được đầu tiên.
  useEffect(() => {
    if (!isVisual || model?.vision) return;
    const ok = models.find(m => m.vision);
    if (ok) setOpts(o => ({ ...o, modelId: ok.id }));
  }, [isVisual, model, models]);

  function pick(f) {
    if (!f) return;
    setError('');
    // Bỏ file đang chọn trước khi kiểm tra file mới: file mới không hợp lệ thì không lỡ gửi file cũ.
    setFile(null);
    if (fileRef.current) fileRef.current.value = '';
    // Kiểm tra trước khi tải lên (kéo thả không qua bộ lọc "accept" của hộp chọn file).
    if (!ACCEPT_RE.test(f.name)) return setError('Định dạng chưa hỗ trợ. Hãy chọn PDF, Word .docx, ảnh JPG/PNG/WEBP, TXT hoặc Markdown .md.');
    if (!f.size) return setError('File rỗng, hãy chọn file khác.');
    if (maxMb > 0 && f.size > maxMb * 1024 * 1024) return setError(`File quá lớn (tối đa ${maxMb} MB).`);
    // Ảnh có giới hạn riêng 4 MB (server/ingest.js MAX_IMAGE_BYTES): báo ngay, khỏi tải lên rồi mới bị từ chối.
    if (/\.(jpe?g|png|webp)$/i.test(f.name) && f.size > 4 * 1024 * 1024) return setError('Ảnh quá lớn (tối đa 4 MB). Hãy giảm kích thước ảnh.');
    setFile(f);
  }

  async function submit(e) {
    e.preventDefault();
    if (submitting.current) return;
    setError('');
    if (tab === 'file' && !file) return setError('Hãy chọn tài liệu cần dịch.');
    if (tab === 'text' && text.trim().length < 2) return setError('Hãy dán văn bản cần dịch.');
    if (model && !usable(model)) return setError('Model này không đọc được PDF/ảnh. Hãy chọn model khác.');
    if (opts.sourceLang === opts.targetLang) return setError('Ngôn ngữ nguồn và ngôn ngữ đích đang giống nhau. Hãy chọn ngôn ngữ đích khác.');
    submitting.current = true;
    setBusy(true);
    if (!requestId.current) requestId.current = newRequestId();
    const fd = new FormData();
    fd.append('requestId', requestId.current);
    Object.entries({ ...opts, templateId: tplNotApplicable ? 'default' : opts.templateId }).forEach(([k, v]) => fd.append(k, v));
    if (tab === 'file') fd.append('file', file); else fd.append('text', text);
    try {
      // XHR thay cho fetch để biết % đã tải lên (file PDF lớn mất vài giây đến vài chục giây).
      const data = await new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        xhrRef.current = x;
        x.open('POST', '/api/jobs');
        x.timeout = UPLOAD_TIMEOUT_MS;
        x.upload.onprogress = (ev) => { if (ev.lengthComputable) setUpload(Math.round((ev.loaded / ev.total) * 100)); };
        // Lỗi bên trong onload không tự làm Promise thất bại: bọc lại để form không kẹt ở "Đang chuẩn bị…".
        x.onload = () => {
          try {
            let d = null;
            try { d = JSON.parse(x.responseText); } catch {}
            if (!d || typeof d !== 'object') d = {};
            const ok = x.status >= 200 && x.status < 300;
            if (ok && d.jobId) resolve(d);
            else if (ok) reject(new Error('Máy chủ trả kết quả lạ. Xem danh sách tài liệu gần đây trước khi gửi lại.'));
            else if (d.error) reject(new Error(d.error));
            else if (x.status === 401) reject(new Error('Phiên đăng nhập đã hết, hãy tải lại trang và đăng nhập lại.'));
            else if (x.status === 413) reject(new Error(`File quá lớn${maxMb > 0 ? ` (tối đa ${maxMb} MB)` : ''}.`));
            else reject(new Error(`Không tạo được yêu cầu dịch (mã ${x.status}).`));
          } catch { reject(new Error('Không tạo được yêu cầu dịch.')); }
        };
        // Có thể máy chủ đã nhận file trước khi mất kết nối: bấm gửi lại dùng cùng mã yêu cầu nên không tạo job trùng.
        x.onerror = () => reject(new Error('Mất kết nối. Bấm "Bắt đầu dịch" lần nữa để thử lại: tài liệu đã gửi sẽ không bị dịch hai lần.'));
        x.ontimeout = () => reject(new Error('Tải lên quá lâu nên đã dừng. Bấm "Bắt đầu dịch" lần nữa để thử lại: tài liệu đã gửi sẽ không bị dịch hai lần.'));
        x.onabort = () => reject(new Error('Đã dừng tải lên.'));
        x.send(fd);
      });
      window.dispatchEvent(new Event(JOBS_CHANGED));
      router.push(`/app/jobs/${data.jobId}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
      setUpload(null);
      submitting.current = false;
    } finally {
      xhrRef.current = null;
    }
  }

  if (!models.length) {
    return <div className="card p-8 text-center text-muted">Hệ thống chưa bật model nào. Vui lòng quay lại sau.</div>;
  }

  return (
    <form onSubmit={submit} className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Dịch tài liệu</h1>
        <span className="text-sm text-muted">Số dư: <b className={balance > 0 ? 'text-accent-dark' : 'text-red-600'}>{fmtBalance(balance)}</b></span>
      </div>

      <div className="mt-5 grid grid-cols-2 rounded-lg border border-line bg-paper p-1 text-sm sm:inline-grid" role="group" aria-label="Cách nhập tài liệu">
        {[['file', 'Tải file lên'], ['text', 'Dán văn bản']].map(([k, l]) => (
          <button type="button" key={k} onClick={() => { setTab(k); setError(''); }} aria-pressed={tab === k}
            className={`min-h-10 rounded-md px-4 font-medium transition-colors ${tab === k ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{l}</button>
        ))}
      </div>

      {tab === 'file' ? (
        <div
          role="button" tabIndex={0} aria-label="Chọn tài liệu cần dịch"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={(e) => {
            // Rê qua chữ/biểu tượng bên trong cũng bắn dragleave: chỉ tắt khi thật sự rời khung.
            if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
          }}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          className={`mt-4 grid min-h-40 cursor-pointer place-items-center rounded-xl border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${drag ? 'border-accent bg-accent/5' : 'border-line hover:border-accent/60 hover:bg-accent/[0.02]'}`}
        >
          <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
          {file ? (
            <div className="fade-up flex max-w-full items-center gap-3 text-left">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent-dark"><IconFile /></span>
              <div className="min-w-0">
                <div className="truncate font-semibold">{file.name}</div>
                <div className="mt-0.5 text-sm text-muted">{sizeLabel(file.size)} · bấm để đổi file</div>
              </div>
            </div>
          ) : (
            <div>
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/10 text-accent-dark"><IconUpload width={22} height={22} /></span>
              <div className="mt-3 font-semibold"><span className="hidden sm:inline">Kéo thả hoặc bấm</span><span className="sm:hidden">Chạm</span> để chọn tài liệu</div>
              <div className="mt-1 text-sm text-muted">PDF (kể cả bản scan), Word .docx, ảnh JPG/PNG/WEBP, TXT, Markdown .md</div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4">
          <textarea className="input min-h-44 font-mono" aria-label="Văn bản cần dịch" aria-describedby={`${uid}-count`} value={text} onChange={e => setText(e.target.value)}
            placeholder="Dán văn bản cần dịch (hỗ trợ Markdown)…" />
          <p id={`${uid}-count`} className="mt-1 text-right text-xs text-muted tabular-nums">{text.length.toLocaleString('vi-VN')} ký tự</p>
        </div>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
        <div>
          <label className="label" htmlFor={`${uid}-to`}>Dịch sang</label>
          <select id={`${uid}-to`} className="input" value={opts.targetLang} onChange={set('targetLang')}>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-from`}>Từ ngôn ngữ</label>
          <select id={`${uid}-from`} className="input" value={opts.sourceLang} onChange={set('sourceLang')}>
            <option value="auto">Tự nhận diện</option>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-mode`}>Kiểu bản dịch</label>
          <select id={`${uid}-mode`} className="input" value={opts.mode} onChange={set('mode')}>
            {Object.entries(MODE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-tpl`}>Chuyên ngành {tplNotApplicable && <span className="normal-case">(chỉ áp dụng PDF/ảnh)</span>}</label>
          {/* Khoá khi không áp dụng nhưng giữ lựa chọn: quay lại PDF/ảnh vẫn còn. */}
          <select id={`${uid}-tpl`} className="input disabled:cursor-not-allowed disabled:opacity-60" value={opts.templateId} onChange={set('templateId')} disabled={tplNotApplicable}>
            {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-6">
        <p className="label" id={`${uid}-model`}>Model AI</p>
        {noVisionModel && <p className="mb-2 text-sm text-amber-800">Chưa có model nào đọc được PDF/ảnh. Hãy dán văn bản hoặc chọn file Word/TXT.</p>}
        <div className="grid gap-2 sm:grid-cols-2 [&>*]:min-w-0" role="radiogroup" aria-labelledby={`${uid}-model`}>
          {visibleModels.map(m => (
            <label key={m.id} className={`flex items-start gap-3 rounded-lg border p-2.5 text-sm sm:p-3 transition ${!usable(m) ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${opts.modelId === m.id ? 'border-accent bg-accent/5 ring-2 ring-accent/20' : 'border-line hover:border-accent/50'}`}>
              <input type="radio" name="model" className="mt-1 accent-[#0e9f9a]" checked={opts.modelId === m.id} disabled={!usable(m)} onChange={() => setOpts(o => ({ ...o, modelId: m.id }))} />
              <span className="flex-1">
                <span className="flex justify-between gap-2 font-semibold"><span className="min-w-0">{m.label}</span><span className="shrink-0 whitespace-nowrap text-accent-dark">~{price(m.page_micro)}/trang</span></span>
                <span className="block text-xs text-muted">{m.description}{!usable(m) && ' (không đọc được PDF/ảnh)'}</span>
                <span className="hidden text-xs text-muted sm:block">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</span>
              </span>
            </label>
          ))}
        </div>
        {(allModels ? models.length > MODELS_SHOWN : hiddenModels > 0) && (
          <button type="button" onClick={() => setAllModels(v => !v)} aria-expanded={allModels}
            className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent-dark">
            {allModels ? 'Thu gọn' : `Xem thêm ${hiddenModels} model`}
            <IconChevron width={16} height={16} className={`transition-transform ${allModels ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
      {balance <= 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Bạn đã hết credit. <Link href="/app/billing" className="font-semibold underline">Nạp thêm credit</Link> để tiếp tục dịch.
        </p>
      )}

      {/* Ghi chú giá: điện thoại hiện trên nút; máy tính nằm cạnh nút. */}
      <p className="mt-6 border-t border-line pt-5 text-xs text-muted sm:hidden">
        Giá/trang là ước tính cho 1 trang A4 nhiều chữ, dịch song ngữ. Credit trừ theo token thật sau mỗi trang hoặc phần{model ? ` (${model.label})` : ''}. Hết credit thì dừng, phần đã dịch vẫn tải được.
      </p>
      {/* Điện thoại: khung nút là con trực tiếp của form nên "dính" được sát trên thanh menu dưới suốt lúc cuộn form. */}
      <div className="sticky bottom-[calc(3.6rem+env(safe-area-inset-bottom))] z-10 -mx-5 mt-3 border-t border-line bg-white px-5 py-3 sm:static sm:mx-0 sm:mt-6 sm:flex sm:flex-row-reverse sm:items-center sm:justify-between sm:gap-3 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-5">
        <button className="btn-accent w-full px-6 py-3 text-base sm:w-auto" disabled={busy || balance <= 0 || noVisionModel}>
          {busy ? <><Spinner /> {upload !== null && upload < 100 ? `Đang tải lên ${upload}%` : 'Đang chuẩn bị…'}</> : 'Bắt đầu dịch'}
        </button>
        {busy && upload !== null && upload < 100 && (
          <button type="button" onClick={() => xhrRef.current?.abort()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-sm text-muted underline sm:mt-0 sm:w-auto">Huỷ tải lên</button>
        )}
        <p className="hidden max-w-md text-xs text-muted sm:block">
          Giá/trang là ước tính cho 1 trang A4 nhiều chữ, dịch song ngữ. Credit trừ theo token thật sau mỗi trang hoặc phần{model ? ` (${model.label})` : ''}. Hết credit thì dừng, phần đã dịch vẫn tải được.
        </p>
      </div>
    </form>
  );
}

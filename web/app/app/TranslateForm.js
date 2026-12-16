'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { credit, usd, MODE_LABEL } from '@/components/format';

const ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,.webp,.txt,.md';

export default function TranslateForm({ models, languages, templates, balance }) {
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
    mode: 'bilingual',
    templateId: 'default',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (k) => (e) => setOpts(o => ({ ...o, [k]: e.target.value }));
  const model = models.find(m => m.id === opts.modelId);
  const isVisual = file && /\.(pdf|jpe?g|png|webp)$/i.test(file.name);

  function pick(f) {
    if (!f) return;
    setError('');
    setFile(f);
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (tab === 'file' && !file) return setError('Hãy chọn tài liệu cần dịch.');
    if (tab === 'text' && text.trim().length < 2) return setError('Hãy dán văn bản cần dịch.');
    setBusy(true);
    const fd = new FormData();
    Object.entries(opts).forEach(([k, v]) => fd.append(k, v));
    if (tab === 'file') fd.append('file', file); else fd.append('text', text);
    try {
      const r = await fetch('/api/jobs', { method: 'POST', body: fd });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Không tạo được yêu cầu dịch');
      router.push(`/app/jobs/${data.jobId}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (!models.length) {
    return <div className="card p-8 text-center text-muted">Hệ thống chưa bật model nào. Vui lòng quay lại sau.</div>;
  }

  return (
    <form onSubmit={submit} className="card p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Dịch tài liệu</h1>
        <span className="text-sm text-muted">Số dư: <b className={balance > 0 ? 'text-accent-dark' : 'text-red-600'}>{credit(balance)} credit</b></span>
      </div>

      <div className="mt-5 inline-flex rounded-lg border border-line bg-paper p-1 text-sm">
        {[['file', 'Tải file lên'], ['text', 'Dán văn bản']].map(([k, l]) => (
          <button type="button" key={k} onClick={() => setTab(k)}
            className={`rounded-md px-4 py-1.5 font-medium ${tab === k ? 'bg-white shadow-sm' : 'text-muted'}`}>{l}</button>
        ))}
      </div>

      {tab === 'file' ? (
        <div
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          className={`mt-4 grid min-h-44 cursor-pointer place-items-center rounded-xl border-2 border-dashed p-6 text-center transition ${drag ? 'border-accent bg-accent/5' : 'border-line hover:border-accent/60'}`}
        >
          <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
          {file ? (
            <div>
              <div className="font-semibold">{file.name}</div>
              <div className="mt-1 text-sm text-muted">{(file.size / 1024 / 1024).toFixed(2)} MB · bấm để đổi file</div>
            </div>
          ) : (
            <div>
              <div className="text-3xl">⬆</div>
              <div className="mt-2 font-semibold">Kéo thả hoặc bấm để chọn tài liệu</div>
              <div className="mt-1 text-sm text-muted">PDF (kể cả bản scan), Word .docx, ảnh JPG/PNG/WEBP, TXT</div>
            </div>
          )}
        </div>
      ) : (
        <textarea className="input mt-4 min-h-44 font-mono" value={text} onChange={e => setText(e.target.value)}
          placeholder="Dán văn bản cần dịch (hỗ trợ Markdown)…" />
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Dịch sang</label>
          <select className="input" value={opts.targetLang} onChange={set('targetLang')}>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Từ ngôn ngữ</label>
          <select className="input" value={opts.sourceLang} onChange={set('sourceLang')}>
            <option value="auto">Tự nhận diện</option>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Kiểu bản dịch</label>
          <select className="input" value={opts.mode} onChange={set('mode')}>
            {Object.entries(MODE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Chuyên ngành {tab === 'file' && file && !isVisual && <span className="normal-case">(chỉ áp dụng PDF/ảnh)</span>}</label>
          <select className="input" value={opts.templateId} onChange={set('templateId')}>
            {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-6">
        <label className="label">Model AI</label>
        <div className="grid gap-2 sm:grid-cols-2">
          {models.map(m => (
            <label key={m.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition ${opts.modelId === m.id ? 'border-accent bg-accent/5 ring-2 ring-accent/20' : 'border-line hover:border-accent/50'}`}>
              <input type="radio" name="model" className="mt-1 accent-[#0e9f9a]" checked={opts.modelId === m.id} onChange={() => setOpts(o => ({ ...o, modelId: m.id }))} />
              <span className="flex-1">
                <span className="flex justify-between font-semibold"><span>{m.label}</span><span className="text-accent-dark">~{credit(m.page_micro)}/trang</span></span>
                <span className="block text-xs text-muted">{m.description}</span>
                <span className="block text-xs text-muted">Vào {usd(m.input_price_per_m)} · Ra {usd(m.output_price_per_m)} / 1M token</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {balance <= 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Bạn đã hết credit. <Link href="/app/billing" className="font-semibold underline">Nạp thêm credit</Link> để tiếp tục dịch.
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <p className="max-w-md text-xs text-muted">
          Credit trừ theo token thật sau mỗi trang ({model ? model.label : ''}). Hết credit giữa chừng thì dừng lại, phần đã dịch vẫn tải được.
        </p>
        <button className="btn-accent px-6 py-3" disabled={busy || balance <= 0}>{busy ? 'Đang tải lên…' : 'Bắt đầu dịch'}</button>
      </div>
    </form>
  );
}

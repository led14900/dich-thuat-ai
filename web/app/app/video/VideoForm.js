'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { balance as fmtBalance, price } from '@/components/format';
import { IconUpload, IconFile, Spinner } from '@/components/Icons';
import { estimateVideo, createVideoJob, newRequestId } from '@/components/video/videoApi';
import { parseYouTubeId, isDrmUrl, clock, speechLang } from '@/components/video/subtitles';
import { useHasVoice, NO_VOICE_HINT } from '@/components/video/voices';
import VoiceClip from '@/components/video/VoiceClip';
import ReadingsEditor from '@/components/video/ReadingsEditor';
import { loadLexicon, saveLexicon } from '@/components/video/lexicon';
import { AI_VOICES, VIENEU_VOICES, SOURCE_LANGS, sizeLabel } from '@/components/video/labels';
import { putBlob, roomFor, stashFile } from '@/components/localVideos';
import { VIDEOS_CHANGED } from './VideoList';

const ACCEPT = 'video/*,audio/*,.mp4,.m4v,.mkv,.mov,.webm,.avi,.mp3,.m4a,.wav,.ogg,.oga,.flac,.aac,.opus';
const MEDIA_RE = /\.(mp4|m4v|mkv|mov|webm|avi|mp3|m4a|wav|ogg|oga|flac|aac|opus)$/i;

/** Đọc độ dài file video/âm thanh ngay trong trình duyệt (không tải lên). → giây, hoặc null. */
function mediaDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(file.type.startsWith('audio') ? 'audio' : 'video');
    const done = (v) => { URL.revokeObjectURL(url); clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(null), 10_000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

const VOICES = [
  ['none', 'Không', 'Chỉ phụ đề'],
  ['browser', 'Giọng trình duyệt', 'Miễn phí, chỉ phát khi xem trên trang'],
  ['vieneu', 'Giọng Việt - VieNeu', 'Đọc tự nhiên, tính credit như Giọng AI'],
  ['ai', 'Giọng AI', 'Tính thêm credit, tải được .m4a và .mp4 đã ghép'],
];
/** Giọng có ghép vào file (.m4a/.mp4): tách nhạc nền, chỉnh âm lượng áp dụng được. */
const isMixed = (v) => v === 'ai' || v === 'vieneu';

export default function VideoForm({ userId, languages, balance, maxMb, maxMinutes, partMinutes = 5, separation = false, vieneu = false, clone = false, respell = true }) {
  const uid = useId();
  const router = useRouter();
  const fileRef = useRef(null);
  const [tab, setTab] = useState('youtube');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [duration, setDuration] = useState(null);
  const [drag, setDrag] = useState(false);
  const [opts, setOpts] = useState({ sourceLang: 'auto', targetLang: 'Vietnamese', voice: 'browser', aiVoice: 'Kore', vieneuVoice: VIENEU_VOICES[0][0], separate: false, reviewReadings: true });
  const [keepLocal, setKeepLocal] = useState(true);
  const [clip, setClipState] = useState(null);  // giọng mẫu (giọng riêng VieNeu): { blob, seconds, url }
  const [consent, setConsent] = useState(false);
  // Xác nhận gắn với đúng đoạn ghi âm: đổi/xoá đoạn ghi thì phải xác nhận lại.
  const setClip = (c) => { setClipState(c); setConsent(false); };
  const [lexicon, setLexicon] = useState([]);   // Từ điển cách đọc (lưu ở trình duyệt)
  const [lexOpen, setLexOpen] = useState(false);
  useEffect(() => { setLexicon(loadLexicon(userId)); }, [userId]);
  const changeLexicon = (list) => setLexicon(saveLexicon(userId, list));
  const [room, setRoom] = useState(null); // { ok, free } cho file đang chọn
  const [est, setEst] = useState(null);   // { estimateMicro, durationSec, title, hasCaptions } | { error }
  const [estBusy, setEstBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState(null);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const abortRef = useRef(null);
  const requestId = useRef(null);
  const pickSeq = useRef(0);        // lần chọn file mới nhất: kết quả đọc file cũ về muộn thì bỏ
  const keepTouched = useRef(false); // người dùng đã tự bật/tắt "Lưu video trên máy này"
  const [checking, setChecking] = useState(false); // đang đọc thời lượng file
  const mounted = useRef(true);
  useEffect(() => { requestId.current = null; }, [tab, url, file, opts, clip, consent, lexicon]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abortRef.current?.(); }; }, []);

  const ytId = tab === 'youtube' ? parseYouTubeId(url) : null;
  const drm = tab === 'youtube' && isDrmUrl(url);
  const set = (k) => (e) => setOpts((o) => ({ ...o, [k]: e.target.value }));
  // Thời lượng theo nguồn đang chọn: file đọc ở trình duyệt, YouTube lấy từ báo giá.
  const srcDuration = tab === 'file' ? duration : est?.durationSec || null;
  const tooLong = !!srcDuration && maxMinutes > 0 && srcDuration > maxMinutes * 60;
  // Giọng Việt - VieNeu: chỉ khi máy chủ bật và dịch sang tiếng Việt.
  const vieneuOk = vieneu && opts.targetLang === 'Vietnamese';
  const voiceList = VOICES.filter(([v]) => v !== 'vieneu' || vieneuOk);
  useEffect(() => { if (opts.voice === 'vieneu' && !vieneuOk) setOpts((o) => ({ ...o, voice: 'ai' })); }, [opts.voice, vieneuOk]);
  const limits = [maxMb > 0 && `${maxMb} MB`, maxMinutes > 0 && `${maxMinutes} phút`].filter(Boolean).join(', ');
  const keepApplies = tab === 'file' && file && !isMixed(opts.voice);
  const hasVoice = useHasVoice(speechLang(opts.targetLang), opts.voice === 'browser');

  // Báo giá: đợi người dùng gõ xong 0,6 giây rồi mới hỏi máy chủ; yêu cầu cũ bị huỷ.
  useEffect(() => {
    const q = tab === 'youtube' ? (ytId ? { url: url.trim(), voice: opts.voice, sourceLang: opts.sourceLang } : null)
      : duration ? { durationSec: duration, voice: opts.voice } : null;
    setEst(null);
    if (!q) return;
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setEstBusy(true);
      try { const d = await estimateVideo(q, ac.signal); if (!ac.signal.aborted) setEst(d); }
      catch (e) { if (!ac.signal.aborted) setEst({ error: e.message }); }
      finally { if (!ac.signal.aborted) setEstBusy(false); }
    }, 600);
    return () => { clearTimeout(t); ac.abort(); setEstBusy(false); };
  }, [tab, ytId, url, duration, opts.voice, opts.sourceLang]);

  async function pick(f) {
    if (!f || busy) return;
    const seq = ++pickSeq.current;
    keepTouched.current = false;
    setError(''); setFile(null); setDuration(null); setRoom(null); setChecking(false);
    if (fileRef.current) fileRef.current.value = '';
    if (!(f.type.startsWith('video/') || f.type.startsWith('audio/') || MEDIA_RE.test(f.name))) return setError('Hãy chọn file video hoặc âm thanh (MP4, MOV, MKV, WEBM, MP3, M4A, WAV…).');
    if (!f.size) return setError('File rỗng, hãy chọn file khác.');
    if (maxMb > 0 && f.size > maxMb * 1024 * 1024) return setError(`File quá lớn (tối đa ${maxMb} MB).`);
    setFile(f);
    setChecking(true);
    const [d, r] = await Promise.all([mediaDuration(f), roomFor(f.size).catch(() => ({ ok: true, free: null }))]);
    if (seq !== pickSeq.current || !mounted.current) return; // đã chọn file khác
    setChecking(false);
    setDuration(d);
    setRoom(r);
    if (!keepTouched.current) setKeepLocal(r.ok);
  }

  async function submit(e) {
    e.preventDefault();
    if (submitting.current) return;
    setError('');
    if (tab === 'youtube') {
      if (drm) return setError('Không hỗ trợ Netflix và dịch vụ có DRM. Hãy dùng Dịch Cabin với âm thanh tab.');
      if (!ytId) return setError('Hãy dán link video YouTube (youtube.com/watch?v=… hoặc youtu.be/…).');
    } else if (!file) return setError('Hãy chọn file video hoặc âm thanh.');
    else if (checking) return setError('Đang đọc file, chờ một chút rồi bấm lại.');
    if (tooLong) return setError(`Video dài quá ${maxMinutes} phút.`);
    const useClone = clone && opts.voice === 'vieneu' && opts.vieneuVoice === 'clone';
    if (useClone && !clip) return setError('Hãy ghi âm hoặc chọn đoạn giọng mẫu 3–8 giây.');
    if (useClone && !consent) return setError('Hãy xác nhận đoạn ghi âm là giọng của chính bạn.');
    submitting.current = true;
    setBusy(true);
    try {
      if (!requestId.current) requestId.current = newRequestId();
      // Chỉ gửi tuỳ chọn đang hiển thị (tuỳ chọn đã ẩn không được áp dụng ngầm).
      const vn = opts.voice === 'vieneu';
      const payload = {
        sourceLang: opts.sourceLang, targetLang: opts.targetLang, voice: opts.voice,
        aiVoice: opts.aiVoice, vieneuVoice: vn && opts.vieneuVoice === 'clone' && !useClone ? VIENEU_VOICES[0][0] : opts.vieneuVoice,
        separate: separation && isMixed(opts.voice) && opts.separate, reviewReadings: vn && respell && opts.reviewReadings,
      };
      const fd = new FormData();
      fd.append('requestId', requestId.current);
      Object.entries(payload).forEach(([k, v]) => fd.append(k, v));
      if (vn && respell && lexicon.length) fd.append('lexicon', JSON.stringify(lexicon));
      if (useClone) { fd.append('cloneConsent', 'true'); fd.append('voiceClip', clip.blob, 'giong-mau.wav'); }
      if (tab === 'youtube') fd.append('url', url.trim()); else fd.append('file', file);
      const job = createVideoJob(fd, { onProgress: setUpload, maxMb });
      abortRef.current = job.abort;
      const d = await job.promise;
      if (tab === 'file') {
        // Giữ file gốc để xem lại kèm phụ đề/giọng trình duyệt mà không phải chọn lại.
        stashFile(d.jobId, file);
        if (keepApplies && keepLocal) await putBlob(userId, d.jobId, 'original', 0, file, file.name).catch(() => {});
      }
      window.dispatchEvent(new Event(VIDEOS_CHANGED));
      if (mounted.current) router.push(`/app/video/${d.jobId}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
      setUpload(null);
      submitting.current = false;
    } finally {
      abortRef.current = null;
    }
  }

  const estLine = est?.error ? <span className="text-amber-800">{est.error}</span>
    : est ? (
      <>
        {est.title && <span className="block truncate font-medium text-ink">{est.title}</span>}
        Ước tính <b className="text-accent-dark">~{price(est.estimateMicro)}</b>
        {est.durationSec ? <> · {clock(est.durationSec)}</> : null}
        {est.hasCaptions ? <> · có phụ đề sẵn, không cần chép lời</> : null}
      </>
    ) : null;

  return (
    <form onSubmit={submit} className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Thuyết minh video</h1>
        <span className="text-sm text-muted">Số dư: <b className={balance > 0 ? 'text-accent-dark' : 'text-red-600'}>{fmtBalance(balance)}</b></span>
      </div>
      <p className="mt-1 text-sm text-muted">Chép lời, dịch phụ đề và đọc thuyết minh cho video YouTube hoặc video của bạn. Video dài được làm từng phần {String(partMinutes).replace('.', ',')} phút, xem được ngay khi phần đầu xong.</p>

      <div className="mt-5 grid grid-cols-2 rounded-lg border border-line bg-paper p-1 text-sm sm:inline-grid" role="group" aria-label="Nguồn video">
        {[['youtube', 'Link YouTube'], ['file', 'Tải file lên']].map(([k, l]) => (
          <button type="button" key={k} disabled={busy} onClick={() => { setTab(k); setError(''); }} aria-pressed={tab === k}
            className={`min-h-10 rounded-md px-4 font-medium transition-colors ${tab === k ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{l}</button>
        ))}
      </div>

      {tab === 'youtube' ? (
        <div className="mt-4">
          <label className="label" htmlFor={`${uid}-url`}>Link video</label>
          <input id={`${uid}-url`} className="input" type="text" inputMode="url" autoComplete="off" placeholder="https://www.youtube.com/watch?v=…"
            value={url} readOnly={busy} onChange={(e) => { setUrl(e.target.value); setError(''); }} aria-describedby={`${uid}-drm`} />
          {url.trim() && !ytId && !drm && <p className="mt-1 text-xs text-amber-800">Link này không phải video YouTube.</p>}
        </div>
      ) : (
        <div
          role="button" tabIndex={0} aria-label="Chọn video hoặc âm thanh"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!busy) fileRef.current?.click(); } }}
          onClick={() => { if (!busy) fileRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          className={`mt-4 grid min-h-36 cursor-pointer place-items-center rounded-xl border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${drag ? 'border-accent bg-accent/5' : 'border-line hover:border-accent/60'}`}
        >
          <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
          {file ? (
            <div className="fade-up flex max-w-full items-center gap-3 text-left">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent-dark"><IconFile /></span>
              <div className="min-w-0">
                <div className="truncate font-semibold">{file.name}</div>
                <div className="mt-0.5 text-sm text-muted" role="status">{sizeLabel(file.size)}{duration ? ` · ${clock(duration)}` : checking ? ' · đang đọc…' : ''} · bấm để đổi file</div>
              </div>
            </div>
          ) : (
            <div>
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/10 text-accent-dark"><IconUpload width={22} height={22} /></span>
              <div className="mt-3 font-semibold"><span className="hidden sm:inline">Kéo thả hoặc bấm</span><span className="sm:hidden">Chạm</span> để chọn video/âm thanh</div>
              <div className="mt-1 text-sm text-muted">MP4, MOV, MKV, WEBM, MP3, M4A, WAV…{limits ? ` tối đa ${limits}` : ''}</div>
            </div>
          )}
        </div>
      )}
      <p id={`${uid}-drm`} className={`mt-2 text-xs ${drm ? 'rounded-lg bg-amber-50 p-3 text-sm text-amber-800' : 'text-muted'}`} role={drm ? 'alert' : undefined}>
        Không hỗ trợ Netflix và dịch vụ có DRM. Với các phim này, hãy dùng <Link href="/app/cabin" className="font-medium underline">Dịch Cabin</Link> âm thanh tab.
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
        <div>
          <label className="label" htmlFor={`${uid}-to`}>Dịch sang</label>
          <select id={`${uid}-to`} className="input" value={opts.targetLang} onChange={set('targetLang')}>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-from`}>Ngôn ngữ trong video</label>
          <select id={`${uid}-from`} className="input" value={opts.sourceLang} onChange={set('sourceLang')}>
            <option value="auto">Tự nhận diện</option>
            {SOURCE_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-5">
        <p className="label" id={`${uid}-voice`}>Giọng thuyết minh</p>
        <div className={`grid gap-2 [&>*]:min-w-0 ${voiceList.length > 3 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`} role="radiogroup" aria-labelledby={`${uid}-voice`}>
          {voiceList.map(([v, l, d]) => (
            <label key={v} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-2.5 text-sm transition sm:p-3 ${opts.voice === v ? 'border-accent bg-accent/5 ring-2 ring-accent/20' : 'border-line hover:border-accent/50'}`}>
              <input type="radio" name="voice" className="mt-1 accent-[#0e9f9a]" checked={opts.voice === v} onChange={() => setOpts((o) => ({ ...o, voice: v }))} />
              <span><span className="block font-semibold">{l}</span>{d && <span className="block text-xs text-muted">{d}</span>}</span>
            </label>
          ))}
        </div>
        {opts.voice === 'ai' && (
          <div className="mt-3 sm:max-w-xs">
            <label className="label" htmlFor={`${uid}-ai`}>Giọng AI</label>
            <select id={`${uid}-ai`} className="input" value={opts.aiVoice} onChange={set('aiVoice')}>
              {AI_VOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
        {opts.voice === 'vieneu' && (
          <div className="mt-3">
            <div className="sm:max-w-xs">
              <label className="label" htmlFor={`${uid}-vn`}>Giọng đọc</label>
              <select id={`${uid}-vn`} className="input" value={opts.vieneuVoice} onChange={set('vieneuVoice')}>
                {VIENEU_VOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                {clone && <option value="clone">Giọng của tôi (ghi âm 8 giây)</option>}
              </select>
            </div>
            {clone && opts.vieneuVoice === 'clone' && (
              <VoiceClip uid={uid} value={clip} onChange={setClip} consent={consent} onConsent={setConsent} />
            )}
            {respell && (
              <div className="mt-3">
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <input type="checkbox" className="mt-1 accent-[#0e9f9a]" checked={opts.reviewReadings}
                    onChange={(e) => setOpts((o) => ({ ...o, reviewReadings: e.target.checked }))} />
                  <span>
                    Cho tôi duyệt cách đọc từ khó trước khi đọc giọng
                    <span className="block text-xs text-muted">
                      Mỗi phần, AI liệt kê từ tiếng Anh, tên riêng, chữ viết tắt kèm cách đọc gợi ý để bạn sửa. Sau 5 phút không sửa thì tự đọc theo gợi ý.
                    </span>
                  </span>
                </label>
                <button type="button" className="mt-2 text-sm font-medium text-accent-dark underline-offset-2 hover:underline"
                  aria-expanded={lexOpen} onClick={() => setLexOpen((x) => !x)}>
                  Từ điển cách đọc của tôi ({lexicon.length}) {lexOpen ? '▴' : '▾'}
                </button>
                {lexOpen && (
                  <div className="mt-2 rounded-lg bg-paper p-3">
                    <p className="mb-2 text-xs text-muted">
                      Từ trong từ điển luôn đọc theo cách bạn ghi, không cần duyệt lại. Từ điển lưu trên trình duyệt này.
                    </p>
                    <ReadingsEditor uid={`${uid}-lex`} value={lexicon} onChange={changeLexicon} allowAdd />
                  </div>
                )}
              </div>
            )}
            <p className="mt-2 text-xs text-muted">
              Đọc bằng VieNeu-TTS chạy trên máy chủ. Từ tiếng Anh, tên riêng, chữ viết tắt được AI chuyển sang cách đọc tiếng Việt; phụ đề giữ nguyên.
              Máy chủ không có GPU nên đọc bằng CPU, lần lượt từng câu: chậm hơn Giọng AI.
            </p>
          </div>
        )}
        {isMixed(opts.voice) && separation && (
          <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 accent-[#0e9f9a]" checked={opts.separate}
              onChange={(e) => setOpts((o) => ({ ...o, separate: e.target.checked }))} />
            <span>
              Tách nhạc nền <span className="text-muted">(chậm hơn, không tốn thêm credit)</span>
              <span className="block text-xs text-muted">
                Bỏ giọng nói gốc, giữ nhạc và tiếng động rồi ghép giọng thuyết minh, nghe như phim lồng tiếng. Chép lời cũng chính xác hơn với video nhạc to.
              </span>
              {opts.separate && (
                <span className="mt-1 block text-xs text-amber-800">
                  Máy chủ không có card đồ hoạ (GPU) nên tách nhạc chạy hoàn toàn bằng CPU: cứ 5 phút video có thể chờ thêm khoảng 3–5 phút.
                </span>
              )}
            </span>
          </label>
        )}
      </div>
      {opts.voice === 'browser' && hasVoice === false && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">{NO_VOICE_HINT}</p>
      )}

      {keepApplies && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 accent-[#0e9f9a]" checked={keepLocal} onChange={(e) => { keepTouched.current = true; setKeepLocal(e.target.checked); }} />
          <span>
            Lưu video trên máy này <span className="text-muted">({sizeLabel(file.size)})</span>
            <span className="block text-xs text-muted">
              {room && !room.ok ? 'Trình duyệt sắp hết chỗ: nên tắt, khi xem lại bạn chọn lại file.' : 'Xem lại không cần chọn lại file. Video không lưu trên máy chủ.'}
            </span>
          </span>
        </label>
      )}

      {tooLong && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">Video dài {clock(srcDuration)}, quá giới hạn {maxMinutes} phút.</p>}
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
      {balance > 0 && est?.estimateMicro > balance && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Ước tính cao hơn số dư. Video sẽ dừng khi hết credit, bạn chỉ trả cho các phần đã xong.{' '}
          <Link href="/app/billing" className="font-semibold underline">Nạp thêm</Link>
        </p>
      )}
      {balance <= 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Bạn đã hết credit. <Link href="/app/billing" className="font-semibold underline">Nạp thêm credit</Link> để tiếp tục.
        </p>
      )}

      <div className="sticky bottom-[calc(3.6rem+env(safe-area-inset-bottom))] z-10 -mx-5 mt-5 border-t border-line bg-white px-5 py-3 sm:static sm:mx-0 sm:flex sm:flex-row-reverse sm:items-center sm:justify-between sm:gap-3 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-5">
        <button className="btn-accent w-full px-6 py-3 text-base sm:w-auto sm:shrink-0" disabled={busy || balance <= 0 || drm || tooLong}>
          {busy ? <><Spinner /> {upload !== null && upload < 100 ? `Đang tải lên ${upload}%` : 'Đang chuẩn bị…'}</> : 'Bắt đầu'}
        </button>
        {busy && upload !== null && upload < 100 && (
          <button type="button" onClick={() => abortRef.current?.()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-sm text-muted underline sm:mt-0 sm:w-auto">Huỷ tải lên</button>
        )}
        <p className="mt-2 min-h-5 min-w-0 text-sm text-muted sm:mt-0 sm:flex-1" aria-live="polite">
          {estBusy ? <span className="inline-flex items-center gap-2"><Spinner /> Đang ước tính giá…</span> : estLine || <span className="text-xs">Giá tính theo độ dài video. Trừ credit theo từng phần đã xong.</span>}
        </p>
      </div>
    </form>
  );
}

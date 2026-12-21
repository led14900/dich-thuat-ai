'use client';
/**
 * Trang một video: tiến độ theo bước/phần, lưu kết quả từng phần vào IndexedDB rồi báo máy chủ xoá (ack),
 * trình phát xem ngay khi phần đầu xong, nút tải phụ đề/chép lời/file lồng tiếng.
 * Kết quả chỉ nằm ở trình duyệt: máy chủ chỉ là nơi lấy về lần đầu.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { price, dt } from '@/components/format';
import { Spinner, IconBack, IconDownload } from '@/components/Icons';
import {
  getVideo, updateVideo, putBlob, getBlob, listBlobs, deleteVideo, roomFor, askPersist, saveBlob, stashedFile,
} from '@/components/localVideos';
import {
  getVideoJob, ackVideo, cancelVideo, deleteVideoJob, openResult, resultUrl, exportDocx, submitReadings,
} from '@/components/video/videoApi';
import {
  mergeCues, readyUntil, unsavedParts, partsSummary, buildSrt, buildVtt, fileBase, clock,
} from '@/components/video/subtitles';
import { VIDEO_STATUS, STAGES, STAGE_LABEL, isActiveStatus, voiceLabel, SOURCE_LANG_LABEL, videoTitle, sizeLabel } from '@/components/video/labels';
import VideoPlayer from '@/components/video/VideoPlayer';
import ReadingsEditor from '@/components/video/ReadingsEditor';
import { mergeLexicon } from '@/components/video/lexicon';

const PART_KINDS = ['audio', 'video', 'voice', 'bg'];
const KIND_LABEL = { audio: 'lồng tiếng', video: 'video', voice: 'giọng lồng tiếng', bg: 'nhạc nền' };
/** Tên nút tải và đuôi tên file theo loại file đã lưu. */
const DL = {
  video: ['Video .mp4', '', 'mp4'], audio: ['Lồng tiếng .m4a', '', 'm4a'],
  voice: ['Chỉ giọng lồng tiếng .m4a', '.giong', 'm4a'], bg: ['Nhạc nền .m4a', '.nhac-nen', 'm4a'],
};

/** Danh sách phần của job (máy chủ luôn chia phần, kể cả video ngắn chỉ có một phần). */
const serverParts = (job) => (Array.isArray(job?.parts) ? job.parts : []);

function skeleton(job) {
  return {
    id: job.id, title: videoTitle(job), source: job.source || {}, duration_sec: job.duration_sec, source_lang: job.source_lang,
    target_lang: job.target_lang, voice: job.voice, ai_voice: job.ai_voice, separate: !!job.separate, tts_engine: job.tts_engine || null, cost_micro: job.cost_micro, created_at: job.created_at,
    part_seconds: job.part_seconds, parts: [], cues: [], complete: false, saved_at: new Date().toISOString(),
  };
}

/** Gộp trạng thái phần từ máy chủ với cờ đã lưu ở máy này. */
function mergeParts(local, server) {
  const have = new Map((local || []).map((p) => [p.n, p]));
  const out = (server?.length ? server : local || []).map((p) => {
    const l = have.get(p.n) || {};
    const f = (k) => (l.saved ? l[k] || false : false);
    return { n: p.n, start: p.start, end: p.end, status: p.status, saved: !!l.saved, audio: f('audio'), video: f('video'), voice: f('voice'), bg: f('bg') };
  });
  return out.sort((a, b) => a.n - b.n);
}

export default function VideoView({ id, userId, langLabels, ttlHours = 2 }) {
  const [rec, setRec] = useState(undefined);      // bản trong IndexedDB: undefined = đang đọc, null = chưa có
  const [job, setJob] = useState(null);           // job trên máy chủ
  const [fatal, setFatal] = useState('');         // không mở được (không có trên máy chủ, cũng không có ở máy này)
  const [netErr, setNetErr] = useState(false);
  const [warn, setWarn] = useState('');
  const [msg, setMsg] = useState('');
  const [savingPart, setSavingPart] = useState(null);
  const [originalUrl, setOriginalUrl] = useState(null);
  const [acting, setActing] = useState(false);
  const [gone, setGone] = useState(false);       // máy chủ không còn video (đã xoá ở nơi khác) nhưng máy này có bản lưu dở
  const [skew, setSkew] = useState(0);           // giờ máy chủ − giờ máy này (ms), cho đếm ngược duyệt cách đọc
  const savingRef = useRef(false);               // đang tải/lưu phần: chưa cho xoá (tránh ghi lại dữ liệu vừa xoá)
  const persistAsked = useRef(false);
  const recRef = useRef(undefined);
  useEffect(() => { recRef.current = rec; }, [rec]);
  const urls = useRef(new Map());                 // "kind|n" → Promise<url>

  // Bản đã lưu ở máy này + file gốc (nếu có).
  useEffect(() => {
    let alive = true;
    getVideo(userId, id).then((r) => { if (alive) { recRef.current = r || null; setRec(r || null); } })
      .catch((e) => { if (alive) { recRef.current = null; setRec(null); setWarn(e.message); } });
    (async () => {
      const b = await getBlob(userId, id, 'original').catch(() => null);
      const f = b?.blob || stashedFile(id);
      if (alive && f) setOriginalUrl(URL.createObjectURL(f));
    })();
    return () => { alive = false; };
  }, [userId, id]);
  useEffect(() => () => { if (originalUrl) URL.revokeObjectURL(originalUrl); }, [originalUrl]);
  useEffect(() => () => {
    for (const p of urls.current.values()) p.then((u) => { if (u?.startsWith('blob:')) URL.revokeObjectURL(u); });
  }, []);

  /** Lưu các phần mới xong; lỗi ném ra để vòng hỏi máy chủ thử lại sau. */
  const saveParts = useCallback(async (d) => {
    const j = d.job;
    const sParts = serverParts(j);
    const todo = unsavedParts(sParts, recRef.current?.parts);
    // Cập nhật trạng thái phần (đang chạy/lỗi) để trình phát biết chờ tới đâu.
    if (recRef.current) setRec((r) => (r ? { ...r, parts: mergeParts(r.parts, sParts) } : r));
    savingRef.current = true;
    try {
      for (const p of todo) {
        setSavingPart(p.n);
        const part = p.n;
        const flags = { audio: false, video: false, voice: false, bg: false };
        // Máy chủ xoá file ngay khi trình duyệt lưu xong, nên lưu đủ thứ cần xem và tải về:
        // video tải lên chỉ cần .mp4 (đã gồm lồng tiếng); file âm thanh cần .m4a; YouTube lưu cả hai
        // (.mp4 là video đã ghép lồng tiếng để tải về). Thêm hai track riêng (giọng, nhạc nền) để chỉnh âm lượng khi xem.
        const need = [...(j.source?.kind !== 'file' ? ['audio', 'video'] : j.source?.hasVideo ? ['video'] : ['audio']), 'voice', 'bg'];
        for (const kind of need) {
          if (!p[kind]) continue;
          try {
            const res = await openResult(id, kind, part);
            const room = await roomFor(res.size);
            if (!room.ok) {
              res.cancel();
              flags[kind] = 'remote';
              setWarn(`Trình duyệt không đủ chỗ lưu file ${KIND_LABEL[kind]}${room.free != null ? ` (còn ${sizeLabel(room.free)})` : ''}. File đang phát từ máy chủ và sẽ bị xoá sau ${ttlHours} giờ: hãy tải về máy.`);
              continue;
            }
            try {
              await putBlob(userId, id, kind, p.n, await res.blob(), '');
            } catch (e) {
              if (e?.name !== 'QuotaExceededError') throw e;
              // Kiểm tra chỗ trống báo đủ nhưng ghi thật thì đầy: phát từ máy chủ như trường hợp thiếu chỗ.
              flags[kind] = 'remote';
              setWarn(`Bộ nhớ trình duyệt đã đầy, chưa lưu được file ${KIND_LABEL[kind]}. File đang phát từ máy chủ và sẽ bị xoá sau ${ttlHours} giờ: hãy tải về máy hoặc xoá bớt video đã lưu.`);
              continue;
            }
            flags[kind] = 'local';
          } catch (e) {
            if (e?.status === 404 || e?.status === 410) continue; // máy chủ không còn file này
            throw e;
          }
        }
        const cues = (d.cues || []).filter((c) => c.part === undefined || Number(c.part) === p.n);
        const saved = await updateVideo(userId, id, (cur) => {
          const base = cur || skeleton(j);
          // Không hạ cờ 'local' (tab khác đã lưu file này) xuống false/'remote'.
          const keepLocal = (x) => Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, x[k] === 'local' ? 'local' : v]));
          const parts = mergeParts(base.parts, sParts).map((x) => (x.n === p.n ? { ...x, saved: true, ...keepLocal(x) } : x));
          return { ...base, cost_micro: j.cost_micro, parts, cues: mergeCues(base.cues, cues), saved_at: new Date().toISOString() };
        });
        recRef.current = saved;
        setRec(saved);
        if (!persistAsked.current) { persistAsked.current = true; askPersist(); }
        if (!Object.values(flags).includes('remote')) {
          ackVideo(id, part).catch(() => { /* máy chủ tự xoá khi hết hạn */ });
        }
      }
    } finally {
      savingRef.current = false;
      setSavingPart(null);
    }
    // Job đã dừng và mọi phần xong đều đã lưu: đánh dấu hoàn tất.
    if (!isActiveStatus(j.status) && recRef.current && !unsavedParts(sParts, recRef.current.parts).length) {
      const done = await updateVideo(userId, id, (cur) => cur && ({ ...cur, complete: true, status: j.status, cost_micro: j.cost_micro, parts: mergeParts(cur.parts, sParts) }));
      if (done) { recRef.current = done; setRec(done); }
    }
  }, [id, userId]);

  // Vòng hỏi máy chủ: đang xử lý thì 3 giây/lần, lỗi mạng thì thưa dần, xong thì dừng.
  useEffect(() => {
    if (rec === undefined) return;
    if (rec?.complete && !rec.parts?.some((p) => PART_KINDS.some((k) => p[k] === 'remote'))) {
      return undefined;
    }
    let alive = true, timer, fails = 0;
    const loop = async () => {
      let next = null;
      try {
        const local = recRef.current?.parts || [];
        const firstUnsaved = (() => { let n = 0; const s = new Set(local.filter((p) => p.saved).map((p) => p.n)); while (s.has(n)) n++; return n; })();
        const d = await getVideoJob(id, firstUnsaved);
        if (!alive) return;
        if (!d?.job) throw new Error('bad');
        setJob(d.job); setNetErr(false); setGone(false); fails = 0;
        const sNow = Date.parse(d.now);
        if (Number.isFinite(sNow)) setSkew(sNow - Date.now());
        await saveParts(d);
        if (isActiveStatus(d.job.status)) next = 3000;
      } catch (e) {
        if (!alive) return;
        if (e?.status === 404 || e?.status === 403) {
          if (!recRef.current) setFatal('Không tìm thấy video này. Có thể đã bị xoá, hoặc kết quả đã lưu ở trình duyệt khác.');
          else { setJob(null); setGone(true); } // còn bản lưu ở máy này: xem/xoá được, không hiện "đang xử lý" mãi
          return;
        }
        if (e?.status === 401) { setFatal(e.message); return; }
        fails++;
        setNetErr(true);
        if (e?.name === 'QuotaExceededError') setWarn('Bộ nhớ trình duyệt đã đầy. Hãy xoá bớt video đã lưu rồi tải lại trang.');
        next = Math.min(60_000, 3000 * 2 ** fails);
      }
      if (alive && next) timer = setTimeout(loop, document.hidden ? Math.max(next, 15_000) : next);
    };
    loop();
    return () => { alive = false; clearTimeout(timer); };
    // Chỉ khởi động khi đọc xong bản lưu (rec từ undefined sang giá trị), không chạy lại mỗi lần lưu phần.
  }, [rec === undefined, id, saveParts]);

  const resolveUrl = useCallback((kind, n) => {
    const p = (recRef.current?.parts || []).find((x) => x.n === n);
    const flag = p?.[kind];
    if (!flag) return Promise.resolve(null);
    const key = `${kind}|${n}|${flag}`;
    if (!urls.current.has(key)) {
      urls.current.set(key, flag === 'remote'
        ? Promise.resolve(resultUrl(id, kind, n))
        : getBlob(userId, id, kind, n).then((b) => (b?.blob ? URL.createObjectURL(b.blob) : null)).catch(() => null)
          .then((u) => { if (!u) urls.current.delete(key); return u; })); // lỗi đọc tạm thời: lần sau đọc lại
    }
    return urls.current.get(key);
  }, [id, userId]);

  async function pickOriginal(file) {
    setOriginalUrl(URL.createObjectURL(file));
    const room = await roomFor(file.size);
    if (room.ok) putBlob(userId, id, 'original', 0, file, file.name).catch(() => {});
  }

  async function cancel() {
    if (acting || !confirm('Dừng xử lý video này? Các phần đã xong vẫn giữ, chỉ tính tiền các phần đã xong.')) return;
    setActing(true); setMsg('');
    try { await cancelVideo(id); setJob((j) => (j ? { ...j, status: 'canceled' } : j)); } catch (e) { setMsg(e.message); }
    finally { setActing(false); }
  }

  async function remove() {
    if (savingRef.current) { setMsg('Đang lưu kết quả vào trình duyệt, chờ lưu xong rồi xoá.'); return; }
    if (acting || !confirm('Xoá video này khỏi trình duyệt và máy chủ? Phụ đề và file lồng tiếng đã lưu sẽ mất. Lịch sử credit vẫn giữ.')) return;
    setActing(true); setMsg('');
    try {
      try { await deleteVideoJob(id); } catch (e) {
        // Mất mạng / máy chủ lỗi: vẫn cho xoá bản lưu trên máy này nếu người dùng muốn.
        if (e?.status && e.status < 500) throw e;
        if (!confirm(`${e.message}\n\nChỉ xoá bản lưu trên trình duyệt này? Video trên máy chủ sẽ còn tới khi hết hạn.`)) { setActing(false); return; }
      }
      await deleteVideo(userId, id);
      window.location.href = '/app/video';
    } catch (e) { setMsg(e.message); setActing(false); }
  }

  // ── Hiển thị ──────────────────────────────────────────────────────────────
  const view = job || rec;
  const parts = useMemo(() => {
    const merged = mergeParts(rec?.parts, job ? serverParts(job) : null);
    // Trình phát chỉ chạy qua phần đã lưu ở máy này (hoặc phần lỗi).
    return merged.map((p) => ({ ...p, status: p.saved ? 'done' : p.status === 'failed' ? 'failed' : p.status === 'done' ? 'running' : p.status }));
  }, [rec?.parts, job]);
  const cues = rec?.cues || [];
  const complete = !!rec?.complete;
  const ready = readyUntil(parts, complete);

  if (fatal) {
    return (
      <main className="wrap py-4 sm:py-8">
        <BackLink />
        <div className="card mt-2 p-6 text-center"><p className="text-red-700" role="alert">{fatal}</p></div>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="wrap py-4 sm:py-8">
        <BackLink />
        <div className="card mt-2 p-6" aria-busy="true" aria-label="Đang tải">
          <div className="skeleton h-5 w-2/3" /><div className="skeleton mt-3 h-4 w-1/2" />
          {netErr && <p className="mt-4 text-sm text-amber-800" role="status">Không kết nối được máy chủ, đang thử lại…</p>}
        </div>
      </main>
    );
  }

  const status = job?.status || rec?.status || (complete ? 'done' : gone ? 'partial' : 'running');
  const [label, cls] = VIDEO_STATUS[status] || [status, ''];
  const active = isActiveStatus(status);
  const sum = partsSummary(job ? serverParts(job) : rec?.parts);
  const pct = Math.round(Math.max(0, Math.min(1, Number(job?.progress) || (sum.total ? sum.done / sum.total : 0))) * 100);
  const src = view.source || {};
  const target = langLabels[view.target_lang] || view.target_lang;
  const from = view.source_lang === 'auto' || !view.source_lang ? 'Tự nhận diện' : SOURCE_LANG_LABEL[view.source_lang] || view.source_lang;
  const stageIdx = STAGES.findIndex(([k]) => k === job?.stage);
  const stages = STAGES.map(([k, l]) => [k, k === 'voice' && voiceLabel(job || view) === 'Giọng Việt - VieNeu' ? 'Đọc giọng Việt' : l]).filter(([k]) => (view.voice === 'ai' || (k !== 'voice' && k !== 'mux')) && (k !== 'review' || (job?.tts_engine === 'vieneu' && job?.review_readings)) && (k !== 'separate' || (view.voice === 'ai' && (job?.separate ?? view.separate))));
  const stageName = (stages.find(([k]) => k === job?.stage) || [])[1] || STAGE_LABEL[job?.stage];
  // Đọc giọng (Giọng AI, VieNeu): câu đã đọc / tổng số câu của phần đang chạy.
  const sp = job?.stage_progress;
  const detail = sp?.total > 0 ? `: câu ${sp.done}/${sp.total} (${Math.round((sp.done / sp.total) * 100)}%)` : '';
  const headline = status === 'queued' ? 'Đang xếp hàng, sắp bắt đầu…'
    : sum.total > 1 && sum.running.length
      ? `Phần ${sum.running[0] + 1}/${sum.total} · ${stageName || 'đang xử lý'}${detail}`
      : `${stageName || 'Đang xử lý'}${detail}${detail ? '' : '…'}`;
  const showPlayer = cues.length > 0 || (rec && rec.parts?.some((p) => p.saved));

  return (
    <main className="wrap py-4 sm:py-8">
      <BackLink />
      <div className="card mt-2 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="line-clamp-2 text-lg font-bold [overflow-wrap:anywhere] sm:text-xl" title={videoTitle(view)}>{videoTitle(view)}</h1>
            <p className="mt-1 text-sm text-muted">
              {src.kind === 'youtube' ? 'YouTube' : 'File tải lên'} · {from} → {target} · {voiceLabel(job || view)}{(job || view).ai_voice === 'clone' ? ' · Giọng riêng' : ''}{(job?.separate ?? view.separate) ? ' · Tách nhạc nền' : ''}
              {view.duration_sec ? ` · ${clock(view.duration_sec)}` : ''}
            </p>
          </div>
          <span className={`badge shrink-0 gap-1.5 px-3 py-1 text-sm ${cls}`}>
            {active && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden="true" />}{label}
          </span>
        </div>

        {active && (
          <div className="fade-up mt-5 rounded-xl bg-accent/5 p-4">
            <p className="font-semibold" aria-live="polite">{headline}</p>
            <ol className="mt-3 flex flex-wrap gap-2 text-xs" aria-label="Các bước">
              {stages.map(([k, l]) => {
                const i = STAGES.findIndex(([x]) => x === k);
                const state = stageIdx < 0 ? 'todo' : i < stageIdx ? 'done' : i === stageIdx ? 'now' : 'todo';
                return (
                  <li key={k} className={`badge gap-1 ${state === 'done' ? 'bg-emerald-50 text-emerald-700' : state === 'now' ? 'bg-blue-50 text-blue-700' : 'bg-white text-muted'}`}>
                    {state === 'now' && <Spinner className="h-3 w-3" />}{state === 'done' && '✓ '}{l}
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct > 0 ? pct : undefined} aria-label="Tiến độ">
              {pct === 0 ? <div className="progress-indeterminate h-full" /> : <div className="progress-active h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />}
            </div>
            {pct > 0 && <p className="mt-1 text-right text-xs text-muted tabular-nums">Tổng {pct}%</p>}
            {job?.review && <ReviewReadings key={job.review.part} id={id} userId={userId} review={job.review} parts={sum.total} skew={skew} />}
            {sum.total > 1 && (
              <>
                <ul className="mt-3 flex flex-wrap gap-1" aria-label="Các phần">
                  {(job ? serverParts(job) : []).map((p) => (
                    <li key={p.n} title={`Phần ${p.n + 1}: ${clock(p.start)}–${clock(p.end)}`}
                      className={`h-2 w-6 rounded-full ${p.status === 'done' ? 'bg-emerald-500' : p.status === 'running' ? 'progress-active bg-accent' : p.status === 'failed' ? 'bg-red-500' : 'bg-line'}`}>
                      <span className="sr-only">Phần {p.n + 1}: {PART_STATUS[p.status] || 'đang chờ'}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted">Xong {sum.done}/{sum.total} phần. Bạn xem được ngay phần đã xong trong lúc máy chủ làm tiếp.</p>
              </>
            )}
            <button type="button" onClick={cancel} disabled={acting} className="mt-3 inline-flex min-h-11 items-center text-sm text-muted underline hover:text-ink">Dừng xử lý</button>
          </div>
        )}

        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div><dt className="inline text-muted">Đã trừ: </dt><dd className="inline font-semibold text-accent-dark">{price(view.cost_micro)}</dd></div>
          {job?.estimate_micro > 0 && <div><dt className="inline text-muted">Ước tính: </dt><dd className="inline">~{price(job.estimate_micro)}</dd></div>}
          {view.created_at && <div><dt className="inline text-muted">Tạo lúc: </dt><dd className="inline">{dt(view.created_at)}</dd></div>}
        </dl>

        {sum.failed > 0 && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Có {sum.failed} phần chưa dịch được. Các phần khác vẫn xem bình thường.</p>}
        {job?.error && <p className={`mt-3 rounded-lg p-3 text-sm ${status === 'done' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'}`}>{job.error}</p>}
        {savingPart !== null && <p className="mt-3 flex items-center gap-2 text-sm text-muted" role="status"><Spinner /> Đang lưu {sum.total > 1 ? `phần ${savingPart + 1}` : 'kết quả'} vào trình duyệt…</p>}
        {warn && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800" role="alert">{warn}</p>}
        {msg && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{msg}</p>}
        {netErr && <p className="mt-3 text-xs text-amber-800" role="status">Không kết nối được máy chủ, đang thử lại…</p>}
        {gone && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800" role="status">Máy chủ không còn video này. Bạn vẫn xem được các phần đã lưu trên trình duyệt này.</p>}
        {!active && rec === null && job?.status === 'done' && savingPart === null && (
          <p className="mt-3 text-sm text-muted">Kết quả không còn trên máy chủ. Có thể bạn đã lưu ở trình duyệt khác.</p>
        )}
      </div>

      {showPlayer && (
        <div className="mt-4">
          <VideoPlayer key={src.kind === 'youtube' ? 'yt' : originalUrl ? 'file' : 'x'} rec={rec || view} cues={cues} parts={parts} ready={ready}
            complete={complete} resolveUrl={resolveUrl} originalUrl={originalUrl} onPickOriginal={pickOriginal} />
          <Downloads id={id} userId={userId} rec={rec} job={job} complete={complete} />
          <p className="mt-3 text-xs text-muted">Video, phụ đề và file lồng tiếng chỉ lưu trên trình duyệt này. Máy chủ xoá ngay khi trình duyệt lưu xong.</p>
        </div>
      )}

      <div className="mt-6 text-right">
        <button type="button" onClick={remove} disabled={acting || active} className="inline-flex min-h-11 items-center gap-1 px-2 text-sm text-red-700 hover:underline disabled:opacity-50">Xoá video này</button>
      </div>
    </main>
  );
}

const PART_STATUS = { done: 'đã xong', running: 'đang xử lý', failed: 'chưa dịch được', pending: 'đang chờ' };

function BackLink() {
  return (
    <Link href="/app/video" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
      <IconBack width={16} height={16} /> Lồng tiếng video khác
    </Link>
  );
}

function Downloads({ id, userId, rec, job, complete }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [blobs, setBlobs] = useState([]);
  const cues = rec?.cues || [];
  const base = fileBase(videoTitle(rec || job));
  const savedParts = (rec?.parts || []).filter((p) => p.saved).length;
  useEffect(() => {
    let alive = true;
    listBlobs(userId, id).then((b) => { if (alive) setBlobs(b.filter((x) => x.kind !== 'original').sort((a, b2) => a.part - b2.part || Object.keys(DL).indexOf(a.kind) - Object.keys(DL).indexOf(b2.kind))); }).catch(() => {});
    return () => { alive = false; };
  }, [userId, id, savedParts]);

  const text = (kind, mode) => {
    const body = kind === 'srt' ? buildSrt(cues, mode) : buildVtt(cues, mode);
    saveBlob(new Blob([body], { type: kind === 'srt' ? 'application/x-subrip' : 'text/vtt' }), `${base}${mode === 'bilingual' ? '.song-ngu' : ''}.${kind}`);
  };
  async function docx() {
    setBusy('docx'); setErr('');
    try { saveBlob(await exportDocx({ cues, mode: 'bilingual', title: videoTitle(rec || job) }), `${base}.docx`); }
    catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }
  async function part(b) {
    setErr('');
    const r = await getBlob(userId, id, b.kind, b.part).catch(() => null);
    const [, s0, ext] = DL[b.kind] || DL.audio;
    const suffix = b.kind === 'bg' && !(rec?.separate ?? job?.separate) ? '.tieng-goc' : s0;
    if (!r?.blob) { setErr('Không đọc được file này trên trình duyệt. Có thể đã bị xoá ở tab khác.'); return; }
    saveBlob(r.blob, `${base}${rec?.parts?.length > 1 ? `.phan-${b.part + 1}` : ''}${suffix}.${ext}`);
  }
  const btn = 'btn-ghost px-3';

  return (
    <section className="card mt-4 p-4 sm:p-5" aria-labelledby="dl-h">
      <h2 id="dl-h" className="flex items-center gap-2 font-bold"><IconDownload width={18} height={18} /> Tải về</h2>
      {!complete && <p className="mt-1 text-xs text-muted">Video đang xử lý: file tải bây giờ chỉ có phần đã xong.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={!cues.length} onClick={() => text('srt', 'translated')}>Phụ đề .srt</button>
        <button type="button" className={btn} disabled={!cues.length} onClick={() => text('srt', 'bilingual')}>.srt song ngữ</button>
        <button type="button" className={btn} disabled={!cues.length} onClick={() => text('vtt', 'translated')}>Phụ đề .vtt</button>
        <button type="button" className={btn} disabled={!cues.length} onClick={() => text('vtt', 'bilingual')}>.vtt song ngữ</button>
        <button type="button" className={btn} disabled={!cues.length || busy === 'docx'} onClick={docx}>{busy === 'docx' && <Spinner />}Chép lời .docx</button>
      </div>
      {blobs.length > 0 && (
        <details className="mt-3 text-sm" open={blobs.length <= 6}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-accent-dark">File lồng tiếng trên máy này ({blobs.length})</summary>
          {(rec?.parts?.length || 0) > 1 && <p className="text-xs text-muted">Video dài được lưu theo từng phần. Máy chủ không giữ bản ghép trọn bộ.</p>}
          <div className="mt-1 flex flex-wrap gap-2">
            {blobs.map((b) => (
              <button key={`${b.kind}-${b.part}`} type="button" className={btn} onClick={() => part(b)}>
                {b.kind === 'bg' && !(rec?.separate ?? job?.separate) ? 'Tiếng gốc .m4a' : (DL[b.kind] || DL.audio)[0]}{(rec?.parts?.length || 0) > 1 ? ` · phần ${b.part + 1}` : ''} <span className="font-normal text-muted">{sizeLabel(b.size)}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      {err && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{err}</p>}
    </section>
  );
}

/** Duyệt cách đọc từ khó của một phần trước khi Giọng Việt - VieNeu đọc. Quá hạn thì máy chủ tự đọc theo gợi ý. */
function ReviewReadings({ id, userId, review, parts, skew = 0 }) {
  const [list, setList] = useState(() => (Array.isArray(review.readings) ? review.readings : []));
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  // Theo giờ máy chủ (skew): đồng hồ máy này lệch không làm khoá nút sớm hay cho gửi sau hạn.
  const left = Math.max(0, Math.ceil(((Number(review.until) || 0) - (now + skew)) / 1000));
  const send = async () => {
    setBusy(true);
    setErr('');
    const clean = list.map((x) => ({ term: x.term, say: String(x.say || '').trim() })).filter((x) => x.say);
    try {
      await submitReadings(id, review.part, clean);
      if (keep) mergeLexicon(userId, clean);
      setSent(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (sent) return <p className="mt-4 rounded-lg bg-white p-3 text-sm" role="status">Đã nhận cách đọc. Đang đọc giọng…</p>;
  return (
    <section className="mt-4 rounded-xl border border-amber-200 bg-white p-4" aria-labelledby={`rv-${review.part}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`rv-${review.part}`} className="font-semibold">
          Duyệt cách đọc{parts > 1 ? ` · phần ${review.part + 1}` : ''}
        </h2>
        <span className="text-xs text-muted tabular-nums" aria-live="off">
          {left > 0 ? `Tự đọc theo gợi ý sau ${clock(left)}` : 'Đang đọc theo gợi ý…'}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        Sửa cách đọc bằng âm tiết tiếng Việt, ví dụ &quot;iPhone → ai phôn&quot;. Bấm ✕ để đọc như chữ gốc. Phụ đề không đổi.
      </p>
      <fieldset disabled={busy || left <= 0} className="min-w-0">
        <div className="mt-3">
          <ReadingsEditor uid={`rv-${id}-${review.part}`} value={list} onChange={setList} />
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[#0e9f9a]" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          Lưu vào từ điển cách đọc của tôi (lần sau không cần duyệt lại)
        </label>
      </fieldset>
      {err && <p className="mt-2 text-sm text-red-700" role="alert">{err}</p>}
      <button type="button" className="btn-accent mt-3" onClick={send} disabled={busy || left <= 0}>
        {busy && <Spinner className="h-4 w-4" />}Đọc theo cách này
      </button>
    </section>
  );
}

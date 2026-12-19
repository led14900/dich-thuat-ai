'use client';
/**
 * Trình phát Lồng tiếng video: YouTube (IFrame Player API chính thức) hoặc <video> (file gốc trên máy / mp4 đã ghép
 * theo từng phần), phụ đề chạy theo thời gian, giọng đọc trình duyệt hoặc track lồng tiếng AI đồng bộ, danh sách câu.
 *
 * Mọi nguồn phát được bọc thành một "adapter" { time, paused, play, pause, seek, getVol, setVol } với thời gian tuyệt đối
 * (giây tính từ đầu video), một vòng lặp 5 lần/giây lo phụ đề, giọng đọc, đồng bộ âm thanh, hạ âm lượng và chờ phần sau.
 */
import { MIX_KEY } from '@/components/prefKeys';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supportsSpeech, pickVoice, useHasVoice, NO_VOICE_HINT } from './voices';
import {
  activeCueIndex, lastStartedIndex, cueLines, nextSpeechIndex, speechRate, speechLang, needsResync,
  partAt, partSettled, waitMinutes, clock, buildVtt,
} from './subtitles';
import { loadYouTubeApi } from './youtube';

const TICK_MS = 200;
const DUCK = 0.25; // âm lượng video khi đang đọc lồng tiếng (so với mức người dùng đặt)

const SIZE_CLS = {
  sm: 'text-sm sm:text-base group-data-[fs=true]:text-xl',
  md: 'text-base sm:text-xl group-data-[fs=true]:text-3xl',
  lg: 'text-lg sm:text-2xl group-data-[fs=true]:text-4xl',
};

/** iPhone Safari không cho phóng to cả khung (chỉ thẻ video): khi đó để nút phóng to của chính YouTube. */
function canFullscreen() {
  const el = typeof document !== 'undefined' ? document.documentElement : null;
  return !!(el && (el.requestFullscreen || el.webkitRequestFullscreen));
}

/** Danh sách câu: chỉ vẽ lại khi đổi câu đang phát hoặc có câu mới (đồng hồ chạy 5 lần/giây). */
const CueList = memo(function CueList({ cues, curIdx, listRef, seekRef, userScrollAt }) {
  return (
    <ul ref={listRef} onWheel={() => { userScrollAt.current = Date.now(); }} onTouchMove={() => { userScrollAt.current = Date.now(); }}
      className="max-h-[45vh] overflow-y-auto overscroll-contain lg:max-h-[min(70vh,640px)]">
      {cues.length === 0 && <li className="p-4 text-sm text-muted">Chưa có câu nào.</li>}
      {cues.map((c, k) => (
        <li key={`${c.part ?? 0}-${c.i ?? k}`} data-k={k}>
          <button type="button" onClick={() => seekRef.current?.(c.start)} aria-current={k === curIdx ? 'true' : undefined}
            className={`flex w-full gap-3 border-b border-line/60 px-4 py-2.5 text-left text-sm transition-colors hover:bg-paper ${k === curIdx ? 'bg-accent/10' : ''}`}>
            <span className="shrink-0 pt-0.5 text-xs text-muted tabular-nums">{clock(c.start)}</span>
            <span className="min-w-0">
              <span className={`block ${k === curIdx ? 'font-semibold text-ink' : ''}`}>{c.translated || c.text}</span>
              {c.translated && c.text && <span className="mt-0.5 block text-xs text-muted">{c.text}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
});

function loadMix() {
  try {
    const m = JSON.parse(localStorage.getItem(MIX_KEY) || '{}');
    const ok = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 1);
    return { voice: ok(m.voice), bg: ok(m.bg) };
  } catch { return { voice: 1, bg: 1 }; }
}

/** iPhone/iPad không cho đặt volume của thẻ audio: khi đó đi qua Web Audio (GainNode), tạo trong lúc người dùng thao tác. */
const gains = new WeakMap();
let audioCtx = null;
function setLevel(el, x, gesture = false) {
  if (!el) return;
  const g = gains.get(el);
  if (g) { g.gain.value = x; return; }
  el.volume = x;
  if (!gesture || Math.abs(el.volume - x) < 0.01) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx ||= new AC();
    const node = audioCtx.createGain();
    audioCtx.createMediaElementSource(el).connect(node).connect(audioCtx.destination);
    node.gain.value = x;
    gains.set(el, node);
    audioCtx.resume?.().catch(() => {});
  } catch { /* trình duyệt không hỗ trợ: giữ âm lượng mặc định */ }
}

function Level({ label, value, onChange }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <span className="w-24 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
      <input type="range" min="0" max="100" step="5" value={Math.round(value * 100)} aria-label={label}
        onChange={(e) => onChange(Number(e.target.value) / 100)} className="h-2 min-w-0 flex-1 accent-[#0e9f9a]" />
      <span className="w-10 shrink-0 text-right text-xs text-muted tabular-nums">{Math.round(value * 100)}%</span>
    </label>
  );
}

function Seg({ label, value, options, onChange }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
      <div className="inline-flex rounded-lg border border-line bg-paper p-0.5" role="group" aria-label={label}>
        {options.map(([v, l, aria]) => (
          <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v} aria-label={aria}
            className={`min-h-10 min-w-10 rounded-md px-2.5 text-sm font-medium transition-colors ${value === v ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{l}</button>
        ))}
      </div>
    </div>
  );
}

/** Nạp và giữ một track âm thanh khớp thời gian hình. Trả true khi track đang phát. */
function syncTrack(el, kind, p, t, paused, jumped, resolveUrl, rate = 1) {
  const key = `${kind}|${p.n}`;
  if (el.dataset.key !== key) {
    if (Number(el.dataset.retryAt || 0) > Date.now()) return false;
    el.dataset.key = key;
    // Bỏ nguồn cũ ngay: không phát nhầm phần trước trong lúc nạp phần mới.
    if (el.getAttribute('src')) { el.pause(); el.removeAttribute('src'); try { el.load(); } catch {} }
    resolveUrl(kind, p.n).catch(() => null).then((url) => {
      if (el.dataset.key !== key) return;
      if (url) { el.src = url; el.dataset.retryAt = ''; }
      else { delete el.dataset.key; el.dataset.retryAt = String(Date.now() + 2000); } // chưa có file: thử lại sau
    });
    return false;
  }
  if (!el.src || el.readyState < 1) return false;
  if (el.playbackRate !== rate) { try { el.playbackRate = rate; } catch {} }
  const want = t - p.start;
  if (needsResync(want, el.currentTime) || jumped) { try { el.currentTime = want; } catch {} }
  if (!paused && el.paused) el.play().catch(() => {});
  return !paused && !el.paused;
}

export default function VideoPlayer({ rec, cues, parts, ready, complete, resolveUrl, originalUrl, onPickOriginal }) {
  const source = rec.source || {};
  const hasPartFile = (k) => (parts || []).some((p) => p[k] === 'local' || p[k] === 'remote');
  // Nguồn hình: YouTube; mp4 đã ghép giọng AI (theo phần); hoặc file gốc trên máy.
  // File chỉ có tiếng + giọng AI: phát thẳng các file .m4a đã ghép theo phần (không cần chọn lại file gốc).
  const partKind = hasPartFile('video') ? 'video' : 'audio';
  const mode = source.kind === 'youtube' ? 'youtube'
    : rec.voice === 'ai' && (hasPartFile('video') || (source.hasVideo === false && !originalUrl && hasPartFile('audio'))) ? 'parts'
    : originalUrl ? 'file' : 'none';
  // Hai track riêng (giọng lồng tiếng + nhạc nền/tiếng gốc) trên cùng một phần: trình duyệt tự trộn, chỉnh to nhỏ từng track.
  const isFile = (x) => x === 'local' || x === 'remote';
  const hasStems = rec.voice === 'ai' && (parts || []).some((p) => isFile(p.voice) && isFile(p.bg));
  const aiTrack = mode !== 'parts' && (hasPartFile('audio') || hasStems);
  const canSpeak = supportsSpeech();
  const voiceOptions = [['off', 'Tắt'], ...(canSpeak ? [['browser', 'Giọng trình duyệt']] : []), ...(aiTrack ? [['ai', 'Giọng AI']] : [])];
  const initialVoice = rec.voice === 'ai' && aiTrack ? 'ai' : rec.voice === 'browser' && canSpeak ? 'browser' : 'off';

  const [subMode, setSubMode] = useState('translated');
  const [size, setSize] = useState('md');
  const [voice, setVoice] = useState(initialVoice);
  const [now, setNow] = useState(0);
  const [ytErr, setYtErr] = useState('');
  const [fs, setFs] = useState(false);
  const [partLabel, setPartLabel] = useState('');
  const [mix, setMix] = useState({ voice: 1, bg: 1 });
  useEffect(() => { setMix(loadMix()); }, []);
  const changeMix = (k, x) => {
    setMix((m) => {
      const next = { ...m, [k]: x };
      try { localStorage.setItem(MIX_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
    // Đặt ngay trong lúc kéo (thao tác của người dùng: iPhone mới cho bật Web Audio).
    setLevel(k === 'bg' ? bgRef.current : audioRef.current, x, true);
  };
  const hasVoice = useHasVoice(speechLang(rec.target_lang), voice === 'browser');

  const boxRef = useRef(null);
  const videoRef = useRef(null);
  const audioRef = useRef(null); // giọng AI: bản đã trộn, hoặc chỉ giọng lồng tiếng khi có hai track riêng
  const bgRef = useRef(null);    // nhạc nền/tiếng gốc (khi có hai track riêng)
  const muted = useRef(null);    // đang tắt tiếng trình phát gốc vì track AI đang phát: { was } (trạng thái trước đó)
  const ytHost = useRef(null);
  const yt = useRef(null);       // YT.Player khi đã sẵn sàng
  const listRef = useRef(null);
  const userScrollAt = useRef(0);
  const curPart = useRef(null);  // phần đang nạp vào <video> (mode 'parts')
  const gated = useRef(false);   // đang tự dừng chờ phần sau
  const speech = useRef({ last: -1, utter: null, since: 0, spoke: false });
  const loadGen = useRef(0);     // lần nạp phần mới nhất: lần nạp cũ về muộn thì bỏ
  const duck = useRef({ on: false, base: 1 });
  const seekRef = useRef(null); // seekTo mới nhất: danh sách câu (memo) không phải vẽ lại theo mỗi nhịp đồng hồ
  const lastT = useRef({ t: 0, at: 0 });

  // Giá trị mới nhất cho vòng lặp (không khởi động lại vòng lặp mỗi lần đổi).
  const live = useRef({});
  live.current = { cues, parts, ready, complete, voice, lang: speechLang(rec.target_lang), resolveUrl, mode, partKind, mix };

  // ── Adapter ─────────────────────────────────────────────────────────────
  const loadPart = useCallback(async (p, offset = 0, autoplay = false, gen = ++loadGen.current) => {
    const v = videoRef.current;
    if (!v || !p) return;
    const url = await live.current.resolveUrl(live.current.partKind, p.n).catch(() => null);
    if (gen !== loadGen.current || videoRef.current !== v) return; // đã có lần nạp/tua mới hơn
    if (!url) { // phần lỗi, không có file: nhảy qua phần sau, chưa có thì chờ
      const next = (live.current.parts || []).find((x) => x.n === p.n + 1);
      if (next && partSettled(next)) return loadPart(next, 0, autoplay, gen);
      gated.current = true;
      return;
    }
    curPart.current = p;
    setPartLabel(`Phần ${p.n + 1}/${live.current.parts.length}`);
    if (v.src !== url) {
      v.src = url;
      const ok = await new Promise((res) => {
        const done = (r) => () => { v.removeEventListener('loadedmetadata', yes); v.removeEventListener('error', no); res(r); };
        const yes = done(true), no = done(false);
        v.addEventListener('loadedmetadata', yes, { once: true });
        v.addEventListener('error', no, { once: true });
      });
      if (gen !== loadGen.current) return;
      if (!ok) { curPart.current = null; return; } // nạp lỗi: lần sau nạp lại
    }
    try { v.currentTime = Math.max(0, offset); } catch {}
    if (autoplay) v.play().catch(() => {});
  }, []);

  const adapter = useMemo(() => {
    if (mode === 'youtube') {
      return {
        time: () => { try { return yt.current?.getCurrentTime?.() || 0; } catch { return 0; } },
        paused: () => { try { return yt.current?.getPlayerState?.() !== 1; } catch { return true; } },
        play: () => yt.current?.playVideo?.(),
        pause: () => yt.current?.pauseVideo?.(),
        seek: (t) => { yt.current?.seekTo?.(t, true); return false; },
        rate: () => { try { return yt.current?.getPlaybackRate?.() || 1; } catch { return 1; } },
        getVol: () => { try { return (yt.current?.getVolume?.() ?? 100) / 100; } catch { return 1; } },
        setVol: (x) => yt.current?.setVolume?.(Math.round(x * 100)),
        isMuted: () => { try { return !!yt.current?.isMuted?.(); } catch { return false; } },
        setMuted: (on) => { try { if (on) yt.current?.mute?.(); else yt.current?.unMute?.(); } catch {} },
      };
    }
    const v = () => videoRef.current;
    const offset = () => (mode === 'parts' ? curPart.current?.start || 0 : 0);
    return {
      time: () => (v() ? offset() + (v().currentTime || 0) : 0),
      paused: () => !v() || v().paused,
      play: () => v()?.play().catch(() => {}),
      pause: () => v()?.pause(),
      // play: muốn phát sau khi tua. Trả true nếu đã giao việc phát cho loadPart (đổi phần).
      seek: (t, play) => {
        if (!v()) return false;
        if (mode === 'parts') {
          const p = partAt(live.current.parts, t);
          if (!p) return false;
          if (p.n !== curPart.current?.n) { loadPart(p, t - p.start, play ?? !v().paused); return true; }
          v().currentTime = Math.max(0, t - p.start);
        } else v().currentTime = t;
        return false;
      },
      rate: () => v()?.playbackRate || 1,
      getVol: () => v()?.volume ?? 1,
      setVol: (x) => { if (v()) v().volume = Math.max(0, Math.min(1, x)); },
      isMuted: () => !!v()?.muted,
      setMuted: (on) => { if (v()) v().muted = on; },
    };
  }, [mode, loadPart]);

  // ── YouTube ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (mode !== 'youtube' || !source.videoId) return;
    let alive = true, player = null;
    loadYouTubeApi().then((YT) => {
      if (!alive || !ytHost.current) return;
      player = new YT.Player(ytHost.current, {
        videoId: source.videoId,
        width: '100%', height: '100%',
        // fs:0 — toàn màn hình bằng nút của trang để phụ đề vẫn nằm trên video.
        playerVars: { playsinline: 1, rel: 0, fs: canFullscreen() ? 0 : 1, modestbranding: 1, cc_load_policy: 0, iv_load_policy: 3 },
        events: {
          onReady: () => { if (alive) yt.current = player; },
          onError: (e) => {
            if (!alive) return;
            setYtErr([101, 150].includes(e?.data)
              ? 'Chủ video không cho phát nhúng. Hãy mở video trên YouTube và dùng Dịch Cabin âm thanh tab, hoặc tải file phụ đề.'
              : 'YouTube báo lỗi khi phát video này.');
          },
        },
      });
    }).catch((e) => { if (alive) setYtErr(e.message); });
    return () => { alive = false; yt.current = null; try { player?.destroy?.(); } catch {} };
  }, [mode, source.videoId]);

  // mp4 theo phần: nạp phần đầu khi đã có.
  useEffect(() => {
    if (mode !== 'parts' || curPart.current) return;
    const first = [...(parts || [])].sort((a, b) => a.n - b.n)[0];
    if (first && partSettled(first)) loadPart(first, 0, false);
  }, [mode, parts, loadPart]);

  // ── Giọng trình duyệt ───────────────────────────────────────────────────
  // Chỉ huỷ hàng đợi đọc (dùng chung cả trang) khi trình phát này đã từng đọc.
  const stopSpeech = useCallback(() => {
    speech.current.utter = null;
    if (!speech.current.spoke) return;
    try { if (supportsSpeech()) window.speechSynthesis.cancel(); } catch {}
  }, []);

  const speak = useCallback((cue, t) => {
    const { lang } = live.current;
    const text = cue.translated || cue.text;
    if (!text) return;
    const vo = pickVoice(lang);
    // Không có giọng đúng ngôn ngữ: trình duyệt sẽ đọc bằng giọng mặc định (thường tiếng Anh), nghe sai nên bỏ qua.
    if (!vo && window.speechSynthesis.getVoices().length) return;
    const u = new SpeechSynthesisUtterance(text);
    if (vo) u.voice = vo;
    u.lang = vo?.lang || lang;
    u.rate = speechRate(text, cue.end - t, lang);
    const done = () => { if (speech.current.utter === u) speech.current.utter = null; };
    u.onend = done;
    u.onerror = done;
    speech.current.utter = u;
    speech.current.spoke = true;
    speech.current.since = Date.now();
    try { window.speechSynthesis.speak(u); } catch { speech.current.utter = null; }
  }, []);

  useEffect(() => {
    if (voice !== 'browser') stopSpeech();
    if (voice !== 'ai' && mode !== 'parts') { audioRef.current?.pause(); bgRef.current?.pause(); }
  }, [voice, mode, stopSpeech]);

  // ── Vòng lặp chính ─────────────────────────────────────────────────────
  useEffect(() => {
    const tick = () => {
      const { cues, parts, ready, voice, resolveUrl } = live.current;
      const t = adapter.time();
      const paused = adapter.paused();
      const rate = adapter.rate?.() || 1;
      setNow(t);

      // Tua: thời gian nhảy khác nhịp chạy bình thường → bỏ câu đang đọc, đọc lại từ vị trí mới.
      const wall = Date.now();
      const expected = lastT.current.t + (paused ? 0 : (rate * (wall - lastT.current.at)) / 1000);
      const jumped = Math.abs(t - expected) > 1.5;
      lastT.current = { t, at: wall };

      // Chờ phần sau (file trên máy hoặc mp4 theo phần): tự dừng, phần mới về thì phát tiếp.
      if (mode === 'file' || mode === 'parts') {
        if (!live.current.complete && !paused && t >= ready - 0.05) { adapter.pause(); gated.current = true; }
        else if (gated.current && ready > t + 0.5) {
          gated.current = false;
          if (mode === 'parts' && curPart.current && t >= curPart.current.end - 0.3) {
            const next = parts.find((x) => x.n === curPart.current.n + 1);
            if (next) loadPart(next, 0, true);
          } else adapter.play();
        }
      }

      // Giọng trình duyệt.
      const sp = speech.current;
      if (voice === 'browser' && supportsSpeech()) {
        if (jumped || paused) {
          if (sp.utter) stopSpeech();
          // Phát tiếp: câu đang chạy (nếu còn đủ thời gian) được đọc lại từ đầu.
          sp.last = lastStartedIndex(cues, t) - 1;
        }
        // Chrome đôi khi không bắn sự kiện kết thúc: câu đọc quá lâu thì coi như xong.
        if (sp.utter && Date.now() - sp.since > 30_000) stopSpeech();
        if (!paused && !sp.utter && t < ready) {
          const k = nextSpeechIndex(cues, t, sp.last);
          if (k >= 0) { sp.last = k; speak(cues[k], t); }
        }
      }

      // Track lồng tiếng AI đồng bộ với hình (YouTube, file gốc, hoặc mp4/m4a theo phần khi có hai track riêng).
      const { mix } = live.current;
      const a = audioRef.current;
      const b = bgRef.current;
      const has = (p, k) => p?.[k] === 'local' || p?.[k] === 'remote';
      let aiOn = false;   // track AI đang phát: tắt tiếng trình phát gốc (track đã gồm tiếng gốc, phát cả hai nghe vọng)
      let stemsHere = false;
      if (a && (voice === 'ai' || mode === 'parts')) {
        const p = partAt(parts, t);
        const inPart = p && t >= p.start && t < p.end;
        stemsHere = !!(inPart && has(p, 'voice') && has(p, 'bg') && b);
        const plan = stemsHere ? [[a, 'voice', mix.voice], [b, 'bg', mix.bg]]
          : mode !== 'parts' && inPart && has(p, 'audio') ? [[a, 'audio', 1]] : [];
        if (!stemsHere && b && !b.paused) b.pause();
        if (!plan.length || paused) for (const [el] of plan.length ? plan : [[a]]) if (!el.paused) el.pause();
        let on = plan.length > 0;
        for (const [el, kind, level] of plan) {
          setLevel(el, level);
          on = syncTrack(el, kind, p, t, paused, jumped, resolveUrl, rate) && on;
        }
        aiOn = on && !paused;
      }
      // mp4 theo phần có hai track riêng: luôn tắt tiếng thẻ video (tiếng trong mp4 là bản đã trộn).
      const wantMute = aiOn || (mode === 'parts' && stemsHere);
      if (wantMute && !muted.current) { muted.current = { was: adapter.isMuted() }; adapter.setMuted(true); }
      else if (!wantMute && muted.current) { if (!muted.current.was) adapter.setMuted(false); muted.current = null; }

      // Giọng trình duyệt: hạ âm lượng video khi đang đọc.
      const wantDuck = !paused && voice === 'browser' && !!sp.utter;
      const d = duck.current;
      if (wantDuck && !d.on) { d.base = adapter.getVol(); adapter.setVol(d.base * DUCK); d.on = true; }
      else if (!wantDuck && d.on) { adapter.setVol(d.base); d.on = false; }
    };
    const id = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(id);
      stopSpeech();
      if (duck.current.on) { adapter.setVol(duck.current.base); duck.current.on = false; }
      if (muted.current) { if (!muted.current.was) adapter.setMuted(false); muted.current = null; }
    };
  }, [adapter, mode, loadPart, speak, stopSpeech]);

  // mp4 theo phần: hết một phần thì phát phần sau (hoặc chờ).
  const onEnded = () => {
    if (mode !== 'parts' || !curPart.current) return;
    const next = (parts || []).find((x) => x.n === curPart.current.n + 1);
    if (next && partSettled(next)) loadPart(next, 0, true);
    else if (next) gated.current = true;
  };

  // ── Toàn màn hình (cả khung, để phụ đề vẫn hiện) ─────────────────────────
  useEffect(() => {
    const on = () => setFs(!!boxRef.current && (document.fullscreenElement || document.webkitFullscreenElement) === boxRef.current);
    document.addEventListener('fullscreenchange', on);
    document.addEventListener('webkitfullscreenchange', on);
    return () => { document.removeEventListener('fullscreenchange', on); document.removeEventListener('webkitfullscreenchange', on); };
  }, []);
  const toggleFs = () => {
    const box = boxRef.current;
    if (box && (document.fullscreenElement || document.webkitFullscreenElement) === box) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    } else if (box?.requestFullscreen) box.requestFullscreen().catch(() => {});
    else if (box?.webkitRequestFullscreen) box.webkitRequestFullscreen();
    // iPhone: chỉ <video> mới toàn màn hình được; phụ đề đi theo track VTT gắn sẵn.
    else if (videoRef.current?.webkitEnterFullscreen) videoRef.current.webkitEnterFullscreen();
  };

  // Track VTT cho toàn màn hình kiểu iPhone (chỉ hiện khi đang toàn màn hình hệ thống).
  // Tạo/thu hồi object URL trong cùng effect (không tạo trong render: lần render bị bỏ sẽ rò rỉ URL).
  const [vttUrl, setVttUrl] = useState(null);
  useEffect(() => {
    if (mode !== 'file' || !cues.length) { setVttUrl(null); return undefined; }
    const u = URL.createObjectURL(new Blob([buildVtt(cues, 'translated')], { type: 'text/vtt' }));
    setVttUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [mode, cues]);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const show = (on) => { for (const tr of v.textTracks || []) tr.mode = on ? 'showing' : 'hidden'; };
    show(false);
    const a = () => show(true), b = () => show(false);
    v.addEventListener('webkitbeginfullscreen', a);
    v.addEventListener('webkitendfullscreen', b);
    return () => { v.removeEventListener('webkitbeginfullscreen', a); v.removeEventListener('webkitendfullscreen', b); };
  }, [vttUrl]);

  // ── Danh sách câu: tự cuộn tới câu đang chạy (trong khung danh sách, không kéo cả trang) ───
  const curIdx = lastStartedIndex(cues, now);
  useEffect(() => {
    const ul = listRef.current;
    if (!ul || curIdx < 0 || Date.now() - userScrollAt.current < 4000) return;
    const li = ul.querySelector(`[data-k="${curIdx}"]`);
    if (!li) return;
    const top = li.offsetTop - ul.offsetTop;
    if (top < ul.scrollTop || top + li.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTo({ top: top - ul.clientHeight / 3, behavior: 'smooth' });
  }, [curIdx]);

  const seekTo = (t) => {
    gated.current = false;
    lastT.current = { t: -1e9, at: 0 }; // coi như tua: bỏ câu giọng trình duyệt đang đọc, kể cả khi tua ngắn
    if (!adapter.seek(t, true) && adapter.paused()) adapter.play();
  };

  seekRef.current = seekTo;
  const active = activeCueIndex(cues, now);
  const cue = active >= 0 ? cues[active] : null;
  const lines = cue && subMode !== 'off' ? cueLines(cue, subMode) : [];
  const waiting = !complete && now >= ready - 0.05 && Number.isFinite(ready);
  const failedHere = (parts || []).find((p) => p.status === 'failed' && now >= p.start && now < p.end);
  const total = Number(rec.duration_sec) || 0;

  if (mode === 'none') {
    return (
      <div className="card grid min-h-48 place-items-center p-6 text-center">
        <div>
          <p className="font-semibold">Chưa có video trên máy này</p>
          <p className="mt-1 text-sm text-muted">Chọn lại đúng file video/âm thanh đã tải lên để xem kèm phụ đề.</p>
          <label className="btn-ghost mt-4 cursor-pointer focus-within:ring-2 focus-within:ring-accent/40">
            Chọn file
            <input type="file" accept="video/*,audio/*" className="sr-only" onChange={(e) => e.target.files?.[0] && onPickOriginal?.(e.target.files[0])} />
          </label>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px] [&>*]:min-w-0">
      <div>
        <div ref={boxRef} data-fs={fs} className="group relative aspect-video w-full overflow-hidden rounded-xl bg-black data-[fs=true]:rounded-none">
          {mode === 'youtube' ? (
            <div className="absolute inset-0"><div ref={ytHost} className="h-full w-full" /></div>
          ) : (
            <video ref={videoRef} className="absolute inset-0 h-full w-full" controls playsInline preload="metadata"
              controlsList="nofullscreen nodownload" disablePictureInPicture
              src={mode === 'file' ? originalUrl : undefined} onEnded={onEnded}>
              {vttUrl && <track kind="subtitles" src={vttUrl} srcLang={speechLang(rec.target_lang).slice(0, 2)} label="Bản dịch" />}
            </video>
          )}
          {ytErr && <div className="absolute inset-0 grid place-items-center bg-black/80 p-6 text-center text-sm text-white" role="alert">{ytErr}</div>}

          {(waiting || failedHere) && (
            <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
              <span className="rounded-full bg-black/75 px-3 py-1.5 text-xs text-white sm:text-sm" role="status">
                {failedHere ? 'Đoạn này chưa dịch được do lỗi xử lý.' : `Đang xử lý đoạn tiếp theo… (còn ~${waitMinutes(parts, now, rec.voice)} phút)`}
              </span>
            </div>
          )}

          {lines.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-[12%] flex justify-center px-3 group-data-[fs=true]:bottom-[8%]" aria-live="off">
              <div className={`max-w-[92%] rounded-lg bg-black/70 px-3 py-1.5 text-center leading-snug text-white ${SIZE_CLS[size]}`}>
                <p className="font-semibold">{lines[0]}</p>
                {lines[1] && <p className="mt-0.5 text-[0.8em] text-white/80">{lines[1]}</p>}
              </div>
            </div>
          )}

          <button type="button" onClick={toggleFs} aria-label={fs ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
            className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-lg bg-black/60 text-white opacity-80 transition hover:opacity-100">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {fs ? <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" /> : <path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" />}
            </svg>
          </button>
        </div>
        {(aiTrack || hasStems) && <audio ref={audioRef} preload="auto" hidden />}
        {hasStems && <audio ref={bgRef} preload="auto" hidden />}

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Seg label="Phụ đề" value={subMode} onChange={setSubMode} options={[['translated', 'Bản dịch'], ['bilingual', 'Song ngữ'], ['off', 'Tắt']]} />
          <Seg label="Cỡ chữ" value={size} onChange={setSize} options={[['sm', 'A−', 'Chữ nhỏ'], ['md', 'A', 'Chữ vừa'], ['lg', 'A+', 'Chữ lớn']]} />
          {mode === 'parts'
            ? <span className="text-sm text-muted">Lồng tiếng AI đã ghép trong video</span>
            : <Seg label="Lồng tiếng" value={voice} onChange={setVoice} options={voiceOptions} />}
        </div>
        {hasStems && (mode === 'parts' || voice === 'ai') && (
          <div className="mt-2 grid max-w-2xl gap-x-6 sm:grid-cols-2" role="group" aria-label="Âm lượng">
            <Level label={rec.separate ? 'Nhạc nền' : 'Tiếng gốc'} value={mix.bg} onChange={(x) => changeMix('bg', x)} />
            <Level label="Lồng tiếng" value={mix.voice} onChange={(x) => changeMix('voice', x)} />
          </div>
        )}
        <p className="mt-2 text-xs text-muted tabular-nums">
          {clock(now)}{total ? ` / ${clock(total)}` : ''}
          {mode === 'parts' && partLabel ? ` · ${partLabel}` : ''}
          {!complete && Number.isFinite(ready) ? ` · Đã xử lý tới ${clock(ready)}` : ''}
          {voice === 'browser' ? ' · Giọng trình duyệt chỉ phát trên trang này' : ''}
        </p>
        {voice === 'browser' && hasVoice === false && (
          <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">{NO_VOICE_HINT}</p>
        )}
      </div>

      <section className="card flex min-h-0 flex-col p-0" aria-label="Lời thoại">
        <h2 className="border-b border-line px-4 py-3 text-sm font-bold">Lời thoại <span className="font-normal text-muted">({cues.length.toLocaleString('vi-VN')} câu)</span></h2>
        <CueList cues={cues} curIdx={curIdx} listRef={listRef} seekRef={seekRef} userScrollAt={userScrollAt} />
      </section>
    </div>
  );
}

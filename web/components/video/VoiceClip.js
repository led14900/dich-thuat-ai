'use client';
/**
 * Giọng mẫu cho giọng riêng (clone giọng VieNeu): ghi âm 8 giây hoặc chọn file, đổi sang WAV mono 24 kHz
 * dài tối đa 8 giây ngay trên trình duyệt rồi trả Blob cho form. Không lưu lại ở đâu.
 */
import { useEffect, useRef, useState } from 'react';

const MAX_SEC = 8;
const MIN_SEC = 3;
const RATE = 24000;
const SAMPLE_TEXT = 'Xin chào, mình đang thử giọng đọc thuyết minh. Hôm nay trời đẹp, mình đọc chậm rãi và rõ ràng từng chữ.';

/** AudioBuffer → WAV 16-bit mono 24 kHz, cắt tối đa 8 giây. */
async function toWav(buf) {
  const len = Math.min(buf.duration, MAX_SEC);
  const off = new OfflineAudioContext(1, Math.ceil(len * RATE), RATE);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start(0, 0, len);
  const out = await off.startRendering();
  const pcm = out.getChannelData(0);
  const data = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, s) => { for (let k = 0; k < s.length; k++) data.setUint8(o + k, s.charCodeAt(k)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
  data.setUint32(24, RATE, true); data.setUint32(28, RATE * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  str(36, 'data'); data.setUint32(40, pcm.length * 2, true);
  for (let k = 0; k < pcm.length; k++) data.setInt16(44 + k * 2, Math.max(-1, Math.min(1, pcm[k])) * 0x7fff, true);
  return { blob: new Blob([data], { type: 'audio/wav' }), seconds: len };
}

async function decode(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try { return await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close?.().catch(() => {}); }
}

const MAX_FILE_MB = 20; // giọng mẫu chỉ cần vài giây: không giải mã cả file dài (hết RAM trên điện thoại)

export default function VoiceClip({ uid, value, onChange, consent, onConsent }) {
  const [rec, setRec] = useState(false);   // đang ghi
  const [left, setLeft] = useState(MAX_SEC);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const url = useRef(null);
  const sess = useRef(null);               // phiên ghi hiện tại: { recorder, stream, timer, stopAt, cancelled }
  const alive = useRef(true);

  // Chỉ dọn khi rời giao diện: huỷ phiên ghi (không trả mẫu), tắt micro.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const s = sess.current;
      if (s) { s.cancelled = true; clearInterval(s.timer); try { s.recorder?.state !== 'inactive' && s.recorder?.stop(); } catch {} s.stream?.getTracks().forEach((t) => t.stop()); }
      if (url.current) URL.revokeObjectURL(url.current);
    };
  }, []);

  async function accept(blob) {
    setBusy(true); setErr('');
    try {
      const buf = await decode(blob);
      if (buf.duration < MIN_SEC) throw new Error(`Đoạn ghi âm chưa đủ ${MIN_SEC} giây. Bạn hãy ghi lại.`);
      const w = await toWav(buf);
      if (!alive.current) return;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(w.blob);
      onChange({ ...w, url: url.current });
    } catch (e) {
      // Giữ mẫu cũ (nếu có): chỉ thay khi mẫu mới hợp lệ.
      if (alive.current) setErr(e?.message?.startsWith('Đoạn') ? e.message : 'Không đọc được file âm thanh này. Hãy thử file WAV, MP3, M4A khác hoặc ghi âm trực tiếp.');
    } finally { if (alive.current) setBusy(false); }
  }

  function pickFile(f) {
    if (!f) return;
    if (f.type.startsWith('video/')) return setErr('Hãy chọn file ghi âm giọng của bạn, không dùng file video.');
    if (f.size > MAX_FILE_MB * 1024 * 1024) return setErr(`File quá lớn. Hãy chọn đoạn ghi âm ngắn (dưới ${MAX_FILE_MB} MB).`);
    accept(f);
  }

  const stop = () => { const r = sess.current?.recorder; if (r && r.state !== 'inactive') r.stop(); };

  async function start() {
    if (starting || sess.current) return;
    setErr('');
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return setErr('Trình duyệt này không ghi âm được. Hãy chọn file ghi âm có sẵn.');
    }
    setStarting(true);
    const s = { cancelled: false, stream: null, recorder: null, timer: null, stopAt: 0 };
    sess.current = s;
    try {
      s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (s.cancelled || !alive.current) { s.stream.getTracks().forEach((t) => t.stop()); return; }
      const chunks = [];
      s.recorder = new MediaRecorder(s.stream);
      s.recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      s.recorder.onstop = () => {
        clearInterval(s.timer);
        s.stream.getTracks().forEach((t) => t.stop());
        if (sess.current === s) sess.current = null;
        if (s.cancelled || !alive.current) return;
        setRec(false);
        accept(new Blob(chunks, { type: s.recorder.mimeType || 'audio/webm' }));
      };
      s.recorder.start();
      // Đếm theo đồng hồ thật: tab bị ẩn/chậm thì vẫn dừng đúng 8 giây.
      s.stopAt = performance.now() + MAX_SEC * 1000;
      setLeft(MAX_SEC);
      setRec(true);
      s.timer = setInterval(() => {
        const ms = s.stopAt - performance.now();
        if (ms <= 0 || document.hidden) stop(); else setLeft(Math.ceil(ms / 1000));
      }, 250);
    } catch {
      s.stream?.getTracks().forEach((t) => t.stop());
      if (sess.current === s) sess.current = null;
      if (alive.current) setErr('Không mở được micro. Hãy cho phép trang dùng micro, hoặc chọn file ghi âm có sẵn.');
    } finally { if (alive.current) setStarting(false); }
  }

  return (
    <div className="mt-3 rounded-lg border border-line p-3 text-sm sm:p-4">
      <p className="font-semibold">Giọng mẫu của bạn</p>
      <p className="mt-1 text-xs text-muted">Ghi âm 5–8 giây ở nơi yên tĩnh, đọc tự nhiên. Có thể đọc câu: “{SAMPLE_TEXT}”</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {rec ? (
          <button type="button" className="btn-accent px-3" onClick={stop}>
            <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden />Dừng ({left} giây)
          </button>
        ) : (
          <button type="button" className="btn-ghost px-3" disabled={busy || starting} onClick={start}>{value ? 'Ghi âm lại' : 'Ghi âm 8 giây'}</button>
        )}
        <label className={`btn-ghost cursor-pointer px-3 focus-within:ring-2 focus-within:ring-accent/40 ${rec || busy || starting ? 'pointer-events-none opacity-50' : ''}`}>
          Chọn file
          <input type="file" accept="audio/*" className="sr-only" disabled={rec || busy || starting}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickFile(f); }} />
        </label>
        {busy && <span className="text-xs text-muted">Đang xử lý…</span>}
      </div>
      {value && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <audio src={value.url} controls className="h-10 max-w-full" />
          <span className="text-xs text-muted">{value.seconds.toFixed(1)} giây</span>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-red-700" role="alert">{err}</p>}
      <label className="mt-3 flex cursor-pointer items-start gap-3">
        <input id={`${uid}-consent`} type="checkbox" className="mt-1 accent-[#0e9f9a]" checked={consent} onChange={(e) => onConsent(e.target.checked)} />
        <span className="text-xs">
          Tôi xác nhận đây là giọng của chính tôi, dùng để đọc thuyết minh video của tôi.
          <span className="block text-muted">Đoạn ghi âm chỉ dùng cho video này và bị xoá khỏi máy chủ khi video xử lý xong.</span>
        </span>
      </label>
    </div>
  );
}

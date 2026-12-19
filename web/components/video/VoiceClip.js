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

export default function VoiceClip({ uid, value, onChange, consent, onConsent }) {
  const [rec, setRec] = useState(null); // { recorder, stream, left }
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const url = useRef(null);
  const timer = useRef(null);

  useEffect(() => () => {
    clearInterval(timer.current);
    if (url.current) URL.revokeObjectURL(url.current);
  }, []);
  useEffect(() => () => rec?.stream.getTracks().forEach((t) => t.stop()), [rec]);

  async function accept(blob) {
    setBusy(true); setErr('');
    try {
      const buf = await decode(blob);
      if (buf.duration < MIN_SEC) throw new Error(`Đoạn ghi âm chỉ ${buf.duration.toFixed(1)} giây: cần ít nhất ${MIN_SEC} giây.`);
      const w = await toWav(buf);
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(w.blob);
      onChange({ ...w, url: url.current });
    } catch (e) {
      setErr(e?.message?.startsWith('Đoạn') ? e.message : 'Không đọc được file âm thanh này. Hãy thử file WAV, MP3, M4A khác hoặc ghi âm trực tiếp.');
      onChange(null);
    } finally { setBusy(false); }
  }

  async function start() {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const chunks = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        clearInterval(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        setRec(null);
        accept(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.start();
      let left = MAX_SEC;
      setRec({ recorder, stream, left });
      timer.current = setInterval(() => {
        left -= 1;
        if (left <= 0) recorder.state !== 'inactive' && recorder.stop();
        else setRec((r) => (r ? { ...r, left } : r));
      }, 1000);
    } catch {
      setErr('Không mở được micro. Hãy cho phép trang dùng micro, hoặc chọn file ghi âm có sẵn.');
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-line p-3 text-sm sm:p-4">
      <p className="font-semibold">Giọng mẫu của bạn</p>
      <p className="mt-1 text-xs text-muted">Ghi âm 5–8 giây ở nơi yên tĩnh, đọc tự nhiên. Có thể đọc câu: “{SAMPLE_TEXT}”</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {rec ? (
          <button type="button" className="btn-accent px-3" onClick={() => rec.recorder.stop()}>
            <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden />Dừng ({rec.left} giây)
          </button>
        ) : (
          <button type="button" className="btn-ghost px-3" disabled={busy} onClick={start}>{value ? 'Ghi âm lại' : 'Ghi âm 8 giây'}</button>
        )}
        <label className={`btn-ghost cursor-pointer px-3 ${rec || busy ? 'pointer-events-none opacity-50' : ''}`}>
          Chọn file
          <input type="file" accept="audio/*,video/webm" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) accept(f); }} />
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
          Tôi xác nhận đây là giọng của tôi, hoặc người trong đoạn ghi âm đã đồng ý cho dùng giọng để đọc thuyết minh.
          <span className="block text-muted">Đoạn ghi âm chỉ dùng cho video này và bị xoá khỏi máy chủ khi video xử lý xong.</span>
        </span>
      </label>
    </div>
  );
}

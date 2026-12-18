'use client';
/**
 * Phát giọng đọc bản dịch dạng PCM16 mono 24 kHz nhận từ WebSocket.
 *
 * AudioContext được tạo NGAY TRONG sự kiện bấm nút "Bắt đầu" và gọi resume()
 * để đáp ứng chính sách autoplay trên iOS/Safari.
 */
import { CABIN_AUDIO_OUT_RATE } from '@/server/cabin/protocol';

function base64ToPcm16(b64) {
  const bin = atob(b64);
  const byteLen = bin.length - (bin.length % 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

export function createAudioPlayer({ enabled = true } = {}) {
  const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  let ctx = null;
  if (AudioCtx) {
    try {
      ctx = new AudioCtx({ sampleRate: CABIN_AUDIO_OUT_RATE });
    } catch {
      ctx = new AudioCtx();
    }
    try { ctx.resume(); } catch {}
  }

  let isEnabled = !!enabled;
  let playAt = 0;
  const playing = new Set();

  function clear() {
    for (const src of playing) {
      try { src.onended = null; src.stop(); } catch {}
    }
    playing.clear();
    playAt = 0;
  }

  function enqueue(base64Pcm) {
    if (!isEnabled || !ctx || !base64Pcm) return;
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch {}
    }
    let pcm;
    try {
      pcm = base64ToPcm16(base64Pcm);
    } catch {
      return;
    }
    if (!pcm.length) return;

    const buffer = ctx.createBuffer(1, pcm.length, CABIN_AUDIO_OUT_RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    // Thêm khoảng đệm nhỏ 20 ms khi bắt đầu một lượt phát mới để tránh nổ/cắt đầu âm.
    if (playAt < now) playAt = now + 0.02;
    src.start(playAt);
    playAt += buffer.duration;

    playing.add(src);
    src.onended = () => {
      playing.delete(src);
      if (playing.size === 0 && ctx && playAt <= ctx.currentTime) {
        playAt = 0;
      }
    };
  }

  function setEnabled(next) {
    isEnabled = !!next;
    if (!isEnabled) {
      clear();
    } else if (ctx && ctx.state === 'suspended') {
      try { ctx.resume(); } catch {}
    }
  }

  function close() {
    clear();
    if (ctx && ctx.state !== 'closed') {
      try { ctx.close(); } catch {}
    }
    ctx = null;
  }

  return { enqueue, clear, setEnabled, close };
}

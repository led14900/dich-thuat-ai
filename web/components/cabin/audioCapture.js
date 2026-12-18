'use client';
/**
 * Thu âm thanh đầu vào (Micro hoặc Âm thanh tab trình duyệt) và chuyển sang
 * các khung base64 PCM16 mono 16 kHz dài 80 ms thông qua AudioWorklet.
 */
import { CABIN_AUDIO_IN_RATE } from '@/server/cabin/protocol';

const WORKLET_URL = '/cabin/pcm-capture-worklet.js';

/** Đổi Uint8Array sang base64 theo từng khối 8 KB (không dùng String.fromCharCode(...bigArray)). */
export function bytesToBase64(bytes) {
  const CHUNK = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.length);
    let part = '';
    for (let j = i; j < end; j++) part += String.fromCharCode(bytes[j]);
    binary += part;
  }
  return btoa(binary);
}

/** Chỉ hiện lựa chọn "Âm thanh tab" trên máy tính có getDisplayMedia (không phải điện thoại). */
export function supportsTabAudio() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(ua)) return false;
  if (navigator.maxTouchPoints > 1 && window.innerWidth < 900) return false;
  return true;
}

/** Trình duyệt có tắt được tiếng gốc của tab đang thu hay không (Chrome, Edge trên máy tính). */
export function supportsTabMute() {
  try {
    return !!navigator.mediaDevices.getSupportedConstraints().suppressLocalAudioPlayback;
  } catch {
    return false;
  }
}

function humanizeMediaError(err, source) {
  const name = err?.name || '';
  if (source === 'tab') {
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return 'Bạn đã huỷ chọn tab chia sẻ âm thanh.';
    }
    if (name === 'NotSupportedError' || name === 'TypeError') {
      return 'Trình duyệt này không hỗ trợ lấy âm thanh từ tab. Hãy dùng Chrome/Edge trên máy tính hoặc chuyển sang Micro.';
    }
    return err?.message || 'Không thể lấy âm thanh từ tab trình duyệt.';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Bạn chưa cấp quyền micro. Hãy cho phép micro trên thanh địa chỉ trình duyệt rồi thử lại.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Không tìm thấy micro nào trên thiết bị của bạn.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Micro đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.';
  }
  return err?.message || 'Không thể mở micro. Hãy kiểm tra thiết bị và thử lại.';
}

/**
 * Mở luồng âm thanh và gắn AudioWorklet 16 kHz.
 * Trả về controller { stop(), setMuted(bool), isMuted() }.
 */
export async function startAudioCapture({ source = 'mic', muteTabPlayback = false, onFrame, onLevel, onTrackEnded }) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    throw new Error('Trình duyệt không hỗ trợ thu âm hoặc trang chưa chạy trên HTTPS/localhost.');
  }

  let stream;
  try {
    if (source === 'tab') {
      // muteTabPlayback: người dùng nghe giọng đọc bản dịch, nên tab chỉ được thu chứ không phát ra loa,
      // tránh nghe chồng hai tiếng. restrictOwnAudio: không thu ngược giọng đọc của chính
      // trang này khi người dùng chia sẻ cả màn hình. Trình duyệt không biết trường nào thì bỏ qua trường đó.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { suppressLocalAudioPlayback: !!muteTabPlayback, restrictOwnAudio: true },
        // Âm thanh cả hệ thống gồm luôn giọng đọc bản dịch: chỉ cho chọn khi không nghe bản dịch.
        systemAudio: muteTabPlayback ? 'exclude' : 'include',
      });
      // Dừng ngay track video: chỉ cần âm thanh của tab, đỡ tốn CPU và không quay màn hình.
      for (const vt of stream.getVideoTracks()) {
        try { vt.stop(); } catch {}
        try { stream.removeTrack(vt); } catch {}
      }
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        throw new Error('Hãy tick "Chia sẻ âm thanh tab" (Share tab audio) khi chọn tab để dịch.');
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    }
  } catch (err) {
    throw new Error(humanizeMediaError(err, source));
  }

  let ctx = null;
  let sourceNode = null;
  let workletNode = null;
  let fallbackNode = null;
  let silentGain = null;
  let stopped = false;
  let muted = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { if (workletNode) { workletNode.port.onmessage = null; workletNode.disconnect(); } } catch {}
    try { if (fallbackNode) { fallbackNode.onaudioprocess = null; fallbackNode.disconnect(); } } catch {}
    try { if (sourceNode) sourceNode.disconnect(); } catch {}
    try { if (silentGain) silentGain.disconnect(); } catch {}
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { if (ctx && ctx.state !== 'closed') ctx.close(); } catch {}
  };

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Trình duyệt không hỗ trợ Web Audio API.');

    try {
      ctx = new AudioCtx({ sampleRate: CABIN_AUDIO_IN_RATE });
    } catch {
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    sourceNode = ctx.createMediaStreamSource(stream);
    // Nối qua gain = 0 tới destination để đảm bảo đồ thị âm thanh luôn hoạt động mà không dội loa.
    silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(ctx.destination);

    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      await ctx.audioWorklet.addModule(WORKLET_URL);
      workletNode = new AudioWorkletNode(ctx, 'pcm-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      workletNode.port.onmessage = (ev) => {
        if (stopped) return;
        const { pcm, rms } = ev.data || {};
        if (typeof rms === 'number') onLevel?.(rms);
        if (pcm && !muted) {
          const b64 = bytesToBase64(new Uint8Array(pcm));
          onFrame?.(b64);
        }
      };
      sourceNode.connect(workletNode);
      workletNode.connect(silentGain);
    } else {
      // Dự phòng cho trình duyệt cũ không hỗ trợ AudioWorklet.
      const frameSamples = 1280;
      const ratio = ctx.sampleRate / CABIN_AUDIO_IN_RATE;
      let out = new Int16Array(frameSamples);
      let outIdx = 0;
      let sumSq = 0;
      let pos = 0;
      fallbackNode = ctx.createScriptProcessor(2048, 1, 1);
      fallbackNode.onaudioprocess = (ev) => {
        if (stopped) return;
        const ch0 = ev.inputBuffer.getChannelData(0);
        while (pos < ch0.length) {
          const idx = Math.floor(pos);
          const v = Math.max(-1, Math.min(1, ch0[idx]));
          sumSq += v * v;
          out[outIdx++] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
          if (outIdx >= frameSamples) {
            const rms = Math.sqrt(sumSq / frameSamples);
            onLevel?.(muted ? 0 : rms);
            if (!muted) onFrame?.(bytesToBase64(new Uint8Array(out.buffer)));
            out = new Int16Array(frameSamples);
            outIdx = 0;
            sumSq = 0;
          }
          pos += ratio;
        }
        pos -= ch0.length;
      };
      sourceNode.connect(fallbackNode);
      fallbackNode.connect(silentGain);
    }

    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.addEventListener('ended', () => {
        if (!stopped) onTrackEnded?.();
      });
    }

    return {
      stop,
      setMuted(v) {
        muted = !!v;
        if (workletNode) {
          try { workletNode.port.postMessage({ muted }); } catch {}
        }
        if (muted) onLevel?.(0);
      },
      isMuted() {
        return muted;
      },
      /** Đổi giữa phiên: tắt (true) hoặc phát lại (false) tiếng gốc của tab trên máy này. Trả false nếu không đổi được. */
      async setTabPlaybackMuted(v) {
        if (source !== 'tab' || !audioTrack || !supportsTabMute()) return false;
        try {
          await audioTrack.applyConstraints({ suppressLocalAudioPlayback: !!v });
          return true;
        } catch {
          return false;
        }
      },
    };
  } catch (err) {
    stop();
    throw new Error(err?.message || 'Không thể khởi tạo bộ xử lý âm thanh.');
  }
}

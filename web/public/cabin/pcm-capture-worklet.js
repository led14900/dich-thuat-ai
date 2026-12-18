/**
 * AudioWorklet thu âm và đổi tần số lấy mẫu sang 16 kHz mono PCM 16-bit,
 * gom thành từng khung 80 ms (1280 mẫu = 2560 byte) để gửi qua WebSocket Dịch Cabin.
 *
 * Tự xử lý mọi tần số lấy mẫu gốc của phần cứng (48 kHz, 44.1 kHz, 16 kHz…)
 * vì Safari/Firefox thường giữ nguyên tần số gốc của thiết bị thu.
 */
const TARGET_RATE = 16000;
const FRAME_SAMPLES = 1280; // 80 ms ở 16 kHz

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._out = new Int16Array(FRAME_SAMPLES);
    this._outIdx = 0;
    this._sumSq = 0;
    this._muted = false;
    // Giữ phần dư mẫu chưa đủ 1 bước lấy mẫu giữa các khối 128 mẫu của Web Audio.
    this._ratio = sampleRate / TARGET_RATE;
    this._pos = 0;
    this._lastSample = 0;

    this.port.onmessage = (ev) => {
      if (ev.data && typeof ev.data.muted === 'boolean') {
        this._muted = ev.data.muted;
      }
    };
  }

  _pushSample(v) {
    const clamped = v > 1 ? 1 : v < -1 ? -1 : v;
    this._sumSq += clamped * clamped;
    this._out[this._outIdx++] = clamped < 0
      ? Math.max(-32768, Math.round(clamped * 32768))
      : Math.min(32767, Math.round(clamped * 32767));

    if (this._outIdx >= FRAME_SAMPLES) {
      const rms = Math.sqrt(this._sumSq / FRAME_SAMPLES);
      const buf = this._out;
      this._out = new Int16Array(FRAME_SAMPLES);
      this._outIdx = 0;
      this._sumSq = 0;
      if (!this._muted) {
        this.port.postMessage({ pcm: buf.buffer, rms }, [buf.buffer]);
      } else {
        this.port.postMessage({ rms: 0 });
      }
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const ch1 = input.length > 1 ? input[1] : null;
    const len = ch0.length;

    // Nếu thiết bị đã ở đúng 16 kHz: chép thẳng không cần nội suy.
    if (Math.abs(this._ratio - 1) < 0.0001) {
      for (let i = 0; i < len; i++) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        this._pushSample(s);
      }
      return true;
    }

    // Hạ mẫu / đổi mẫu bằng trung bình theo khoảng bước (chống răng cưa nhẹ khi 48k -> 16k).
    const ratio = this._ratio;
    let pos = this._pos;
    while (pos < len) {
      const start = Math.floor(pos);
      const endFloat = pos + ratio;
      const end = Math.min(len, Math.ceil(endFloat));
      if (ratio >= 1.5 && end > start) {
        let acc = 0;
        let cnt = 0;
        for (let i = start; i < end; i++) {
          const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
          acc += s;
          cnt++;
        }
        this._pushSample(cnt > 0 ? acc / cnt : 0);
      } else {
        // Nội suy tuyến tính khi tỉ lệ gần 1 hoặc nâng mẫu.
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx < 0 ? this._lastSample : (ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx]);
        const nextIdx = Math.min(len - 1, idx + 1);
        const s1 = ch1 ? (ch0[nextIdx] + ch1[nextIdx]) * 0.5 : ch0[nextIdx];
        this._pushSample(s0 + (s1 - s0) * frac);
      }
      pos += ratio;
    }
    this._pos = pos - len;
    this._lastSample = ch1 ? (ch0[len - 1] + ch1[len - 1]) * 0.5 : ch0[len - 1];
    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);

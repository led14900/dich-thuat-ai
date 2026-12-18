'use client';
/**
 * Hook điều phối toàn bộ phiên Dịch Cabin:
 * WebSocket theo giao thức web/server/cabin/protocol.js, thu âm 16 kHz,
 * phát giọng đọc 24 kHz, đồng hồ phiên, Wake Lock, cảnh báo rời trang và lưu bản ghi.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CABIN_PROTOCOL_VERSION,
  C2S,
  S2C,
  CABIN_ERRORS,
  CABIN_UNTRANSLATED,
} from '@/server/cabin/protocol';
import { cabinWsUrl, langLabel } from './cabinApi';
import { startAudioCapture } from './audioCapture';
import { createAudioPlayer } from './audioPlayer';
import { createSpeechPlayer } from './speechPlayer';
import { createSpeechOrder } from './speechOrder';
import { createLiveValue } from './liveValue';
import { markLeaving, resolveLeaving } from './leaveNotice';

/** Sau khi gửi stop, chờ máy chủ gửi ended tối đa chừng này (máy chủ chờ bản dịch cuối ~3,5 giây). */
const STOP_FALLBACK_MS = 5000;
const LEAVE_QUESTION = 'Phiên dịch đang chạy. Dừng và rời trang?';

/** Link điều hướng trong trang (cùng origin, mở tại chỗ, sang trang khác): cần hỏi trước khi rời phiên. */
function inAppLink(ev) {
  if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return null;
  const a = ev.target?.closest?.('a[href]');
  if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return null;
  let url;
  try { url = new URL(a.href, window.location.href); } catch { return null; }
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return a;
}

/** Cập nhật danh sách đoạn theo quy ước seg/text/final: thay thế text của seg hiện có, không cộng dồn. */
function upsertSegment(list, seg, text, final) {
  const numSeg = Number(seg);
  const idx = list.findIndex((item) => item.seg === numSeg);
  if (idx >= 0) {
    const prev = list[idx];
    if (prev.text === text && prev.final === !!final) return list;
    const next = list.slice();
    next[idx] = { ...prev, text, final: !!final };
    return next;
  }
  return [...list, { seg: numSeg, text, final: !!final, ts: Date.now() }];
}

/** Ghép hai danh sách source và translated theo seg tăng dần thành các cặp câu để hiển thị/lưu. */
export function mergeTranscriptPairs(sourceList, translatedList) {
  const map = new Map();
  for (const s of sourceList) {
    map.set(s.seg, {
      seg: s.seg,
      source: s.text,
      sourceFinal: !!s.final,
      translated: '',
      translatedFinal: false,
    });
  }
  for (const t of translatedList) {
    const cur = map.get(t.seg) || {
      seg: t.seg,
      source: '',
      sourceFinal: false,
      translated: '',
      translatedFinal: false,
    };
    cur.translated = t.text;
    cur.translatedFinal = !!t.final;
    map.set(t.seg, cur);
  }
  return [...map.values()].sort((a, b) => a.seg - b.seg);
}

export function useCabinSocket({ initialBalanceMicro = 0, languages = [], onSessionFinished, onQuoteChanged } = {}) {
  // Trạng thái: idle | connecting | running | reconnecting | stopping
  const [status, setStatus] = useState('idle');
  const [sessionId, setSessionId] = useState(null);
  const [sourceSegs, setSourceSegs] = useState([]);
  const [translatedSegs, setTranslatedSegs] = useState([]);
  // Đồng hồ và mức âm thanh đổi liên tục: giữ ngoài state của trang, chỉ component nhỏ đăng ký mới vẽ lại.
  const [secondsStore] = useState(() => createLiveValue(0));
  const [levelStore] = useState(() => createLiveValue(0));
  const [chargedMicro, setChargedMicro] = useState(0);
  const [pricePerMin, setPricePerMin] = useState(0);
  const [balanceMicro, setBalanceMicro] = useState(initialBalanceMicro);
  const [minutesLeft, setMinutesLeft] = useState(null);
  const [maxMinutes, setMaxMinutes] = useState(60);
  const [lowBalance, setLowBalance] = useState(false);
  const [outOfCredit, setOutOfCredit] = useState(false);
  const [error, setError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');
  const [micMuted, setMicMuted] = useState(false);
  const [playAudio, setPlayAudioState] = useState(true);
  // Kiểu phiên máy chủ báo trong READY: 'voice' (model đọc bản dịch) hoặc 'subtitle' (phụ đề trực tiếp).
  const [pipeline, setPipeline] = useState('voice');

  const wsRef = useRef(null);
  const captureRef = useRef(null);
  const playerRef = useRef(null);
  const speechRef = useRef(null);
  const speechOrderRef = useRef(null);
  const wakeLockRef = useRef(null);
  const clockRef = useRef(null);
  const startWallRef = useRef(0);
  const activeMetaRef = useRef(null);
  const sourceRef = useRef([]);
  const translatedRef = useRef([]);
  const secondsRef = useRef(0);
  const chargedRef = useRef(0);
  const playAudioRef = useRef(true);
  const finishedOnceRef = useRef(false);
  const onFinishedRef = useRef(onSessionFinished);
  const onQuoteChangedRef = useRef(onQuoteChanged);
  const languagesRef = useRef(languages);
  const levelStampRef = useRef(0);
  // Thế hệ của lượt bắt đầu: tăng mỗi khi dừng, dọn dẹp hay rời trang. Việc async (mở nguồn âm thanh,
  // xin Wake Lock) xong muộn mà thế hệ đã đổi thì bỏ, không mở kết nối hay giữ màn hình sáng nữa.
  const genRef = useRef(0);

  useEffect(() => { onFinishedRef.current = onSessionFinished; }, [onSessionFinished]);
  useEffect(() => { onQuoteChangedRef.current = onQuoteChanged; }, [onQuoteChanged]);
  useEffect(() => { languagesRef.current = languages; }, [languages]);

  // Đồng bộ số dư từ config khi đang rảnh.
  const syncBalance = useCallback((micro) => {
    if (typeof micro === 'number' && Number.isFinite(micro)) {
      setBalanceMicro(micro);
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const wl = wakeLockRef.current;
    wakeLockRef.current = null;
    if (wl) {
      try { wl.release(); } catch {}
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return;
    const gen = genRef.current;
    try {
      const wl = await navigator.wakeLock.request('screen');
      if (gen !== genRef.current) {
        // Phiên đã dừng trong lúc chờ trình duyệt cấp.
        try { wl.release(); } catch {}
        return;
      }
      if (wakeLockRef.current && wakeLockRef.current !== wl) {
        try { wakeLockRef.current.release(); } catch {}
      }
      wakeLockRef.current = wl;
      wl.addEventListener?.('release', () => {
        if (wakeLockRef.current === wl) wakeLockRef.current = null;
      });
    } catch {
      // Trình duyệt từ chối hoặc tiết kiệm pin: bỏ qua không báo lỗi.
    }
  }, []);

  const stopClock = useCallback(() => {
    if (clockRef.current) {
      clearInterval(clockRef.current);
      clockRef.current = null;
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    genRef.current++;
    stopClock();
    releaseWakeLock();
    if (captureRef.current) {
      try { captureRef.current.stop(); } catch {}
      captureRef.current = null;
    }
    if (playerRef.current) {
      try { playerRef.current.close(); } catch {}
      playerRef.current = null;
    }
    if (speechOrderRef.current) {
      speechOrderRef.current.close();
      speechOrderRef.current = null;
    }
    if (speechRef.current) {
      speechRef.current.close();
      speechRef.current = null;
    }
    levelStore.set(0);
    setMicMuted(false);
  }, [levelStore, releaseWakeLock, stopClock]);

  /** Lưu bản ghi phiên (một lần). Trả false nếu không có gì để lưu (chưa READY hoặc đã lưu). */
  const emitFinished = useCallback((reason, summary = {}) => {
    if (finishedOnceRef.current) return false;
    const meta = activeMetaRef.current;
    if (!meta) return false;
    finishedOnceRef.current = true;
    const finalSeconds = typeof summary.seconds === 'number' ? summary.seconds : secondsRef.current;
    const finalCharged = typeof summary.charged_micro === 'number' ? summary.charged_micro : chargedRef.current;
    const pairs = mergeTranscriptPairs(sourceRef.current, translatedRef.current).filter(
      (p) => (p.source && p.source.trim()) || (p.translated && p.translated.trim())
    );
    const record = {
      id: meta.sessionId || `local_${Date.now()}`,
      started_at: meta.startedAt,
      ended_at: new Date().toISOString(),
      source: meta.source,
      target_lang: meta.targetLang,
      target_lang_label: langLabel(meta.targetLang, languagesRef.current),
      voice: meta.voice || '',
      seconds: finalSeconds,
      charged_micro: finalCharged,
      credit_micro_per_min: meta.pricePerMin || 0,
      end_reason: reason || 'user',
      // Tài khoản relay đã tính tiền (có thể khác prop userId nếu vừa đổi tài khoản ở tab khác).
      viewer_id: meta.viewerId ?? null,
      pairs,
    };
    activeMetaRef.current = null;
    onFinishedRef.current?.(record);
    return true;
  }, []);

  const setPlayAudio = useCallback((next) => {
    const val = !!next;
    playAudioRef.current = val;
    setPlayAudioState(val);
    if (playerRef.current) {
      playerRef.current.setEnabled(val);
    }
    speechRef.current?.setEnabled(val);
    // Âm thanh tab: nghe bản dịch thì tắt tiếng gốc của tab trên máy này, chỉ đọc chữ thì phát lại.
    const tabSwitch = captureRef.current?.setTabPlaybackMuted?.(val);
    tabSwitch?.then((ok) => {
      if (!ok && activeMetaRef.current?.source === 'tab') {
        setInfoNotice(val
          ? 'Trình duyệt không tắt được tiếng gốc của tab giữa phiên. Bạn hãy tự tắt tiếng tab đó để chỉ nghe bản dịch.'
          : 'Trình duyệt không bật lại được tiếng gốc của tab giữa phiên. Bạn hãy dừng rồi bắt đầu lại phiên để nghe tiếng gốc.');
      }
    });
  }, []);

  const toggleMicMuted = useCallback(() => {
    const cap = captureRef.current;
    if (!cap) return;
    const next = !cap.isMuted();
    cap.setMuted(next);
    setMicMuted(next);
    const ws = wsRef.current;
    if (next && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: C2S.MEDIA_END })); } catch {}
    }
  }, []);

  const stop = useCallback((reasonNote = '') => {
    genRef.current++;
    const ws = wsRef.current;
    if (captureRef.current) {
      try { captureRef.current.stop(); } catch {}
      captureRef.current = null;
    }
    levelStore.set(0);
    setMicMuted(false);

    if (ws && ws.readyState === WebSocket.OPEN) {
      setStatus('stopping');
      if (reasonNote) setInfoNotice(reasonNote);
      try { ws.send(JSON.stringify({ type: C2S.STOP })); } catch {}
      // Máy chủ chờ các đoạn cuối dịch xong rồi mới gửi ended; dự phòng nếu quá lâu không thấy.
      setTimeout(() => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          try { ws.close(1000, 'user'); } catch {}
          cleanupMedia();
          setStatus('idle');
          emitFinished('user');
        }
      }, STOP_FALLBACK_MS);
      return;
    }

    if (ws) {
      wsRef.current = null;
      try { ws.close(); } catch {}
    }
    cleanupMedia();
    setStatus('idle');
    emitFinished('user');
  }, [cleanupMedia, emitFinished, levelStore]);

  /**
   * price, pipeline: giá mỗi phút và kiểu phiên đang hiện cho người dùng. Máy chủ so lại trước khi trừ tiền;
   * khác thì báo lỗi "giá đã đổi" (onQuoteChanged) và không mở phiên.
   */
  const start = useCallback(async ({ source = 'mic', targetLang = 'en', voice = '', echo = false, sourceLang = '', price, pipeline: shownPipeline }) => {
    if (wsRef.current || status === 'connecting' || status === 'running' || status === 'reconnecting') {
      return;
    }

    setError('');
    setInfoNotice('');
    setLowBalance(false);
    setOutOfCredit(false);
    setSourceSegs([]);
    setTranslatedSegs([]);
    sourceRef.current = [];
    translatedRef.current = [];
    secondsStore.set(0);
    secondsRef.current = 0;
    setChargedMicro(0);
    chargedRef.current = 0;
    setSessionId(null);
    setMinutesLeft(null);
    finishedOnceRef.current = false;
    const gen = ++genRef.current;

    // QUAN TRỌNG cho iOS/Safari: tạo AudioContext phát âm NGAY TRONG lượt bấm nút, trước mọi await.
    const player = createAudioPlayer({ enabled: playAudioRef.current });
    playerRef.current = player;

    setStatus('connecting');

    // Mở nguồn âm thanh trước (để trình duyệt giữ user gesture khi xin quyền getDisplayMedia / getUserMedia).
    let capture;
    try {
      capture = await startAudioCapture({
        source,
        muteTabPlayback: source === 'tab' && playAudioRef.current,
        onFrame: (b64) => {
          const sock = wsRef.current;
          if (sock && sock.readyState === WebSocket.OPEN) {
            try { sock.send(JSON.stringify({ type: C2S.AUDIO, data: b64 })); } catch {}
          }
        },
        onLevel: (rms) => {
          // Giới hạn cập nhật giao diện tối đa ~8 lần/giây để nhẹ pin điện thoại.
          const now = Date.now();
          if (now - levelStampRef.current < 125) return;
          levelStampRef.current = now;
          levelStore.set(Math.min(1, rms * 4.5));
        },
        onTrackEnded: () => {
          stop('Nguồn âm thanh đã ngừng chia sẻ nên phiên dịch đã dừng.');
        },
      });
      // Tạm tắt gửi audio cho tới khi máy chủ trả READY.
      capture.setMuted(true);
      if (gen !== genRef.current) {
        // Bạn đã bấm Dừng (hoặc rời trang) trong lúc trình duyệt xin quyền: không mở phiên nữa.
        try { capture.stop(); } catch {}
        return;
      }
      captureRef.current = capture;
    } catch (err) {
      if (gen !== genRef.current) return;
      cleanupMedia();
      setStatus('idle');
      setError(err?.message || 'Không thể mở nguồn âm thanh.');
      return;
    }

    const wsUrl = cabinWsUrl();
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      cleanupMedia();
      setStatus('idle');
      setError('Không thể mở kết nối WebSocket Dịch Cabin.');
      return;
    }

    wsRef.current = ws;
    let receivedEnded = false;
    let receivedReady = false;

    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      const startFrame = {
        type: C2S.START,
        v: CABIN_PROTOCOL_VERSION,
        mode: 'translate',
        source,
        target_lang: targetLang,
        echo: !!echo,
      };
      if (voice) startFrame.voice = voice;
      if (sourceLang && sourceLang !== 'auto') startFrame.source_lang = sourceLang;
      if (Number.isSafeInteger(price) && price >= 0) startFrame.credit_micro_per_min = price;
      if (shownPipeline === 'voice' || shownPipeline === 'subtitle') startFrame.pipeline = shownPipeline;
      try {
        ws.send(JSON.stringify(startFrame));
      } catch {
        setError('Không gửi được yêu cầu bắt đầu phiên.');
        stop();
      }
    };

    ws.onmessage = (ev) => {
      if (wsRef.current !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case S2C.READY: {
          receivedReady = true;
          const sid = msg.session_id || `cab_${Date.now()}`;
          const ppm = Number(msg.credit_micro_per_min) || 0;
          const bal = typeof msg.balance_micro === 'number' ? msg.balance_micro : balanceMicro;
          const maxM = Number(msg.max_minutes) || 60;
          setSessionId(sid);
          setPricePerMin(ppm);
          setBalanceMicro(bal);
          setMaxMinutes(maxM);
          setChargedMicro(ppm);
          chargedRef.current = ppm;
          setMinutesLeft(ppm > 0 ? Math.floor(bal / ppm) : null);
          // Phụ đề trực tiếp không có giọng từ máy chủ: đọc bản dịch bằng giọng của trình duyệt.
          const subtitle = msg.pipeline === 'subtitle';
          setPipeline(subtitle ? 'subtitle' : 'voice');
          if (subtitle && !speechRef.current) {
            speechRef.current = createSpeechPlayer({ targetLang, enabled: playAudioRef.current });
            // Các đoạn dịch song song có thể về lệch thứ tự: đọc đúng thứ tự đoạn.
            speechOrderRef.current = createSpeechOrder({ speak: (t) => speechRef.current?.speak(t) });
          }

          activeMetaRef.current = {
            sessionId: sid,
            startedAt: new Date().toISOString(),
            source,
            targetLang,
            voice,
            pricePerMin: ppm,
            viewerId: msg.viewer_id ?? null,
          };
          // Đã bấm Dừng trước khi máy chủ sẵn sàng: vẫn ghi nhận phiên (đã tính tiền) nhưng không bật micro.
          if (gen !== genRef.current) break;

          // Bật gửi khung âm thanh sau khi máy chủ sẵn sàng.
          if (captureRef.current) captureRef.current.setMuted(false);
          setMicMuted(false);
          setStatus('running');

          startWallRef.current = Date.now();
          stopClock();
          clockRef.current = setInterval(() => {
            const elapsed = Math.floor((Date.now() - startWallRef.current) / 1000);
            secondsRef.current = elapsed;
            secondsStore.set(elapsed);
          }, 1000);
          acquireWakeLock();
          break;
        }

        case S2C.SOURCE: {
          if (typeof msg.text !== 'string') break;
          if (msg.final) speechOrderRef.current?.expect(msg.seg);
          setSourceSegs((prev) => {
            const next = upsertSegment(prev, msg.seg, msg.text, msg.final);
            sourceRef.current = next;
            return next;
          });
          break;
        }

        case S2C.TRANSLATED: {
          if (typeof msg.text !== 'string') break;
          // Bản dịch chưa đọc được thì vẫn báo để đoạn sau không phải chờ.
          if (msg.final) speechOrderRef.current?.push(msg.seg, msg.text === CABIN_UNTRANSLATED ? null : msg.text);
          setTranslatedSegs((prev) => {
            const next = upsertSegment(prev, msg.seg, msg.text, msg.final);
            translatedRef.current = next;
            return next;
          });
          break;
        }

        case S2C.AUDIO: {
          if (playAudioRef.current && playerRef.current && typeof msg.data === 'string') {
            playerRef.current.enqueue(msg.data);
          }
          break;
        }

        case S2C.INTERRUPTED: {
          playerRef.current?.clear();
          break;
        }

        case S2C.BILLING: {
          if (typeof msg.seconds === 'number') {
            secondsRef.current = msg.seconds;
            secondsStore.set(msg.seconds);
          }
          if (typeof msg.charged_micro === 'number') {
            chargedRef.current = msg.charged_micro;
            setChargedMicro(msg.charged_micro);
          }
          if (typeof msg.balance_micro === 'number') {
            setBalanceMicro(msg.balance_micro);
          }
          if (typeof msg.minutes_left === 'number') {
            setMinutesLeft(msg.minutes_left);
            if (msg.minutes_left > 1) setLowBalance(false);
          }
          break;
        }

        case S2C.LOW_BALANCE: {
          setLowBalance(true);
          if (typeof msg.minutes_left === 'number') {
            setMinutesLeft(msg.minutes_left);
          }
          break;
        }

        case S2C.RECONNECTING: {
          setStatus('reconnecting');
          setInfoNotice('Đang nối lại kết nối dịch trực tiếp, bạn vẫn có thể nói bình thường…');
          break;
        }

        case S2C.RESUMED: {
          setStatus('running');
          setInfoNotice('');
          break;
        }

        case S2C.ERROR: {
          const code = msg.code || '';
          const text = msg.message || 'Phiên dịch gặp sự cố, vui lòng thử lại.';
          setError(text);
          if (code === CABIN_ERRORS.INSUFFICIENT_CREDIT) {
            setOutOfCredit(true);
          }
          if (code === CABIN_ERRORS.QUOTE_CHANGED) {
            // Giá hoặc kiểu phiên đã đổi, chưa trừ tiền: tải lại cấu hình để hiện giá mới.
            onQuoteChangedRef.current?.(msg);
          }
          break;
        }

        case S2C.ENDED: {
          receivedEnded = true;
          if (typeof msg.seconds === 'number') {
            secondsRef.current = msg.seconds;
            secondsStore.set(msg.seconds);
          }
          if (typeof msg.charged_micro === 'number') {
            chargedRef.current = msg.charged_micro;
            setChargedMicro(msg.charged_micro);
          }
          if (typeof msg.balance_micro === 'number') {
            setBalanceMicro(msg.balance_micro);
          }
          if (msg.reason === CABIN_ERRORS.INSUFFICIENT_CREDIT) {
            setOutOfCredit(true);
          }
          setMinutesLeft(null);
          wsRef.current = null;
          cleanupMedia();
          setStatus('idle');
          emitFinished(msg.reason || 'user', msg);
          break;
        }

        default:
          break;
      }
    };

    ws.onerror = () => {
      if (wsRef.current !== ws) return;
      if (!receivedEnded) {
        setError((prev) => prev || 'Không kết nối được tới máy chủ Dịch Cabin. Hãy kiểm tra mạng và thử lại.');
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      setMinutesLeft(null);
      cleanupMedia();
      setStatus('idle');
      if (!receivedEnded) {
        if (receivedReady) {
          setError((prev) => prev || 'Kết nối Dịch Cabin đã bị ngắt. Micro đã tự động tắt.');
          emitFinished('disconnect');
        } else {
          setError((prev) => prev || 'Không thể mở phiên Dịch Cabin. Hãy thử lại sau.');
        }
      }
    };
  }, [acquireWakeLock, balanceMicro, cleanupMedia, emitFinished, levelStore, secondsStore, status, stop, stopClock]);

  const isActive = status === 'connecting' || status === 'running' || status === 'reconnecting' || status === 'stopping';

  // Cảnh báo rời trang khi đang chạy phiên; tự dừng micro khi tab đóng hoặc mất mạng.
  useEffect(() => {
    if (!isActive) return;

    const onBeforeUnload = (ev) => {
      ev.preventDefault();
      ev.returnValue = '';
      return '';
    };
    const onOffline = () => {
      setError('Mất kết nối mạng. Micro đã tự động tắt để tránh gián đoạn.');
      stop();
    };
    const onPageHide = () => {
      genRef.current++;
      if (captureRef.current) {
        try { captureRef.current.stop(); } catch {}
        captureRef.current = null;
      }
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: C2S.STOP })); } catch {}
        try { ws.close(1000, 'pagehide'); } catch {}
      }
      wsRef.current = null;
      releaseWakeLock();
      emitFinished('user');
    };
    // Bấm link trong trang (menu đầu trang, thanh tab dưới…) là điều hướng phía client, không qua beforeunload:
    // hỏi trước khi rời. Đồng ý thì component unmount, phiên dừng và bản ghi được lưu (xem cleanup bên dưới).
    const onLinkClick = (ev) => {
      if (!inAppLink(ev)) return;
      if (window.confirm(LEAVE_QUESTION)) {
        markLeaving();
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
    };
    const onVisibility = () => {
      // Xin lại Wake Lock khi người dùng quay lại tab trên di động.
      if (!document.hidden && !wakeLockRef.current) {
        acquireWakeLock();
      }
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('click', onLinkClick, true);
    return () => {
      document.removeEventListener('click', onLinkClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [acquireWakeLock, emitFinished, isActive, releaseWakeLock, stop]);

  // Dọn tài nguyên khi rời component.
  useEffect(() => {
    return () => {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ type: C2S.STOP })); } catch {}
        }
        try { ws.close(); } catch {}
      }
      cleanupMedia();
      // Rời trang bằng menu (điều hướng phía client) giữa phiên: vẫn lưu bản ghi đã có vào lịch sử.
      // Không có gì để lưu (chưa kết nối xong) thì báo trang đích là phiên đã dừng.
      if (!emitFinished('user')) resolveLeaving('stopped');
    };
  }, [cleanupMedia, emitFinished]);

  const pairs = useMemo(
    () => mergeTranscriptPairs(sourceSegs, translatedSegs),
    [sourceSegs, translatedSegs]
  );

  const clearTranscript = useCallback(() => {
    if (isActive) return;
    setSourceSegs([]);
    setTranslatedSegs([]);
    sourceRef.current = [];
    translatedRef.current = [];
    setError('');
    setInfoNotice('');
    setOutOfCredit(false);
    setLowBalance(false);
  }, [isActive]);

  return {
    status,
    isActive,
    sessionId,
    sourceSegs,
    translatedSegs,
    pairs,
    secondsStore,
    levelStore,
    chargedMicro,
    pricePerMin,
    balanceMicro,
    minutesLeft,
    maxMinutes,
    lowBalance,
    outOfCredit,
    error,
    infoNotice,
    micMuted,
    playAudio,
    pipeline,
    setPlayAudio,
    setError,
    syncBalance,
    start,
    stop,
    toggleMicMuted,
    clearTranscript,
  };
}

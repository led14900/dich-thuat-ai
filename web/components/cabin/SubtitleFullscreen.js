'use client';
/**
 * Chế độ Phụ đề toàn màn hình nền tối: cỡ chữ lớn dễ đọc từ xa (màn hình hội trường, phòng họp).
 * Hỗ trợ Fullscreen API (có fallback phủ toàn cửa sổ) và Document Picture-in-Picture nếu trình duyệt có.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SessionTimer } from './SessionMeters';

const SIZE_CLASSES = {
  md: 'text-2xl sm:text-4xl leading-snug',
  lg: 'text-3xl sm:text-5xl leading-snug',
  xl: 'text-4xl sm:text-6xl leading-tight',
};

export default memo(SubtitleFullscreen);

function SubtitleFullscreen({
  open,
  onClose,
  pairs = [],
  status = 'idle',
  secondsStore,
  targetLangLabel = '',
  onStop,
}) {
  const containerRef = useRef(null);
  const bottomRef = useRef(null);
  const pipWinRef = useRef(null);
  const [fontSize, setFontSize] = useState('lg');
  const [showSource, setShowSource] = useState(true);
  const [pipOpen, setPipOpen] = useState(false);

  const supportsPip = typeof window !== 'undefined' && 'documentPictureInPicture' in window;

  // Vào Fullscreen API (nếu trình duyệt cho phép) và nghe phím Escape.
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    let enteredNativeFs = false;
    if (el && el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen().catch(() => {});
    }
    const onKey = (ev) => {
      if (ev.key === 'Escape') onClose?.();
    };
    const onFsChange = () => {
      if (document.fullscreenElement === el) {
        enteredNativeFs = true;
      } else if (enteredNativeFs && !document.fullscreenElement) {
        // Người dùng bấm Esc thoát fullscreen của trình duyệt: đóng luôn lớp phủ.
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFsChange);
    // Bàn phím và trình đọc màn hình vào hẳn lớp phủ; đóng thì trả về nút đã mở.
    const opener = document.activeElement;
    el?.focus({ preventScroll: true });
    return () => {
      opener?.focus?.({ preventScroll: true });
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [open, onClose]);

  // Cuộn tới đoạn phụ đề mới nhất.
  const latestPairs = pairs.slice(-6);
  const lastPair = latestPairs[latestPairs.length - 1];
  const latestKey = `${pairs.length}:${lastPair?.source || ''}:${lastPair?.translated || ''}`;
  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [open, latestKey]);

  // Cập nhật nội dung cửa sổ Picture-in-Picture (nếu đang mở).
  useEffect(() => {
    const win = pipWinRef.current;
    if (!win || win.closed) return;
    const dstEl = win.document.getElementById('pip-translated');
    const srcEl = win.document.getElementById('pip-source');
    if (dstEl) dstEl.textContent = lastPair?.translated || 'Đang chờ bản dịch…';
    if (srcEl) {
      srcEl.textContent = showSource && lastPair?.source ? lastPair.source : '';
      srcEl.style.display = showSource && lastPair?.source ? 'block' : 'none';
    }
  }, [latestKey, showSource, lastPair]);

  // Đóng cửa sổ PiP khi unmount.
  useEffect(() => {
    return () => {
      if (pipWinRef.current && !pipWinRef.current.closed) {
        try { pipWinRef.current.close(); } catch {}
      }
    };
  }, []);

  async function togglePip() {
    if (!supportsPip) return;
    if (pipWinRef.current && !pipWinRef.current.closed) {
      pipWinRef.current.close();
      pipWinRef.current = null;
      setPipOpen(false);
      return;
    }
    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({ width: 520, height: 220 });
      pipWin.document.title = `Phụ đề Dịch Cabin – ${targetLangLabel}`;
      pipWin.document.body.style.cssText = 'margin:0;padding:16px;background:#0b2545;color:#f7f9fc;font-family:system-ui,sans-serif;display:flex;flex-direction:column;justify-content:center;min-height:100vh;box-sizing:border-box;';
      const src = pipWin.document.createElement('div');
      src.id = 'pip-source';
      src.style.cssText = 'font-size:14px;color:#cbd5e1;margin-bottom:8px;';
      src.textContent = showSource && lastPair?.source ? lastPair.source : '';
      const dst = pipWin.document.createElement('div');
      dst.id = 'pip-translated';
      dst.style.cssText = 'font-size:24px;font-weight:700;line-height:1.35;color:#ffffff;';
      dst.textContent = lastPair?.translated || 'Đang chờ bản dịch…';
      pipWin.document.body.append(src, dst);
      pipWin.addEventListener('pagehide', () => {
        pipWinRef.current = null;
        setPipOpen(false);
      });
      pipWinRef.current = pipWin;
      setPipOpen(true);
    } catch {
      setPipOpen(false);
    }
  }

  if (!open) return null;

  const isRunning = status === 'running' || status === 'reconnecting';

  // Gắn thẳng vào body: trình duyệt không có Fullscreen API (iPhone) vẫn phủ được đầu trang và thanh tab.
  return createPortal(
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label="Phụ đề toàn màn hình"
      data-testid="cabin-fullscreen"
      className="fixed inset-0 z-[60] flex flex-col bg-ink text-white outline-none"
    >
      {/* Thanh điều khiển phía trên */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 text-sm">
          <span className="font-semibold text-[#2bbfb8]">Dịch Cabin</span>
          {targetLangLabel && <span className="text-slate-300">→ {targetLangLabel}</span>}
          {isRunning && (
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs tabular-nums text-slate-200">
              {status === 'reconnecting' ? 'Đang nối lại…' : <SessionTimer store={secondsStore} />}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/15 bg-white/5 p-0.5 text-xs" role="group" aria-label="Cỡ chữ phụ đề">
            {[
              ['md', 'A'],
              ['lg', 'A+'],
              ['xl', 'A++'],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFontSize(k)}
                aria-pressed={fontSize === k}
                className={`min-h-11 rounded-md px-3 font-semibold ${fontSize === k ? 'bg-accent-dark text-white' : 'text-slate-300 hover:text-white'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            aria-pressed={showSource}
            className={`min-h-11 rounded-lg border px-3 text-xs font-medium ${showSource ? 'border-accent bg-accent/20 text-[#5fd6cf]' : 'border-white/15 text-slate-300 hover:bg-white/10'}`}
          >
            Câu gốc
          </button>

          {supportsPip && (
            <button
              type="button"
              onClick={togglePip}
              className="min-h-11 rounded-lg border border-white/15 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              {pipOpen ? 'Đóng cửa sổ nổi' : 'Cửa sổ nổi (PiP)'}
            </button>
          )}

          {isRunning && onStop && (
            <button
              type="button"
              onClick={onStop}
              className="min-h-11 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
            >
              Dừng phiên
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
          >
            Đóng
          </button>
        </div>
      </div>

      {/* Khu vực chữ phụ đề lớn */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-end overflow-y-auto px-6 py-8 sm:px-10 sm:py-12">
        {latestPairs.length === 0 ? (
          <p className="text-center text-2xl text-slate-300">
            {isRunning ? 'Đang lắng nghe… phụ đề sẽ hiện tại đây.' : 'Chưa có câu dịch nào.'}
          </p>
        ) : (
          <div className="space-y-6">
            {latestPairs.map((p, idx) => {
              const isLatest = idx === latestPairs.length - 1;
              return (
                <div
                  key={p.seg}
                  className={isLatest ? 'opacity-100' : 'opacity-60'}
                >
                  {showSource && p.source && (
                    <p className={`text-base sm:text-xl ${p.sourceFinal ? 'text-slate-300' : 'text-slate-300 italic'}`}>
                      {p.source}
                    </p>
                  )}
                  {p.translated && (
                    <p className={`mt-1.5 font-bold ${SIZE_CLASSES[fontSize]} ${p.translatedFinal ? 'text-white' : 'text-slate-300 italic'}`}>
                      {p.translated}
                    </p>
                  )}
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

'use client';
/**
 * Khung hiển thị song song Câu gốc / Câu đã dịch theo thời gian thực.
 * - Máy tính: mỗi hàng một cặp cùng số (đoạn gốc bên trái, bản dịch của nó bên phải).
 * - Điện thoại: chuyển nhanh giữa Cả hai (xếp chồng) / Bản dịch / Câu gốc.
 * - Tự cuộn xuống cuối; khi người dùng cuộn lên thì dừng tự cuộn và hiện nút "Về cuối".
 * - Đoạn chưa chốt (final: false) hiện màu nhạt để phân biệt với câu đã chốt.
 */
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Illustration from '@/components/Illustration';

const SCROLL_BOTTOM_THRESHOLD = 48;
const DESKTOP = '(min-width: 768px)';

function subscribeDesktop(fn) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener('change', fn);
  return () => mq.removeEventListener('change', fn);
}

/** true/false theo cỡ màn hình (mốc md của Tailwind); null khi vẽ phía máy chủ. */
function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches, () => null);
}

export default memo(TranscriptView);

function TranscriptView({
  pairs = [],
  targetLangLabel = 'Bản dịch',
  isActive = false,
  stopping = false,
  onStop,
  onOpenFullscreen,
}) {
  const [mobileTab, setMobileTab] = useState('both'); // both | translated | source
  const desktop = useIsDesktop();
  const [autoScroll, setAutoScroll] = useState(true);
  const desktopSrcRef = useRef(null);
  const mobileListRef = useRef(null);

  const isNearBottom = (el) => {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD;
  };

  const handleScroll = (ev) => {
    const near = isNearBottom(ev.currentTarget);
    setAutoScroll((prev) => (prev === near ? prev : near));
  };

  const scrollToBottom = () => {
    setAutoScroll(true);
    for (const ref of [desktopSrcRef, mobileListRef]) {
      const el = ref.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  };

  // Tự cuộn khi có câu mới nếu người dùng chưa cuộn lên xem lại.
  const latestKey = `${pairs.length}:${pairs[pairs.length - 1]?.source || ''}:${pairs[pairs.length - 1]?.translated || ''}`;
  useEffect(() => {
    if (!autoScroll) return;
    for (const ref of [desktopSrcRef, mobileListRef]) {
      const el = ref.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [latestKey, autoScroll, mobileTab, desktop]);

  const hasContent = pairs.length > 0;

  return (
    <section className="card relative overflow-hidden" aria-label="Bản dịch trực tiếp">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/60 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="whitespace-nowrap text-sm font-semibold text-ink">Nội dung phiên dịch</h2>
          {hasContent && (
            <span className="badge bg-accent/10 text-accent-deep tabular-nums max-sm:hidden">
              {pairs.length} đoạn
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          {isActive && onStop && (
            <button
              type="button"
              onClick={onStop}
              disabled={stopping}
              data-testid="cabin-transcript-stop"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
            >
              <span className="h-2.5 w-2.5 rounded-sm bg-white" aria-hidden="true" />
              {stopping ? 'Đang dừng…' : <><span className="sm:hidden">Dừng</span><span className="hidden sm:inline">Dừng phiên</span></>}
            </button>
          )}

          {onOpenFullscreen && (
            <button
              type="button"
              onClick={onOpenFullscreen}
              className="inline-flex min-h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-ink transition-colors hover:bg-paper"
              title="Mở chế độ phụ đề cỡ lớn toàn màn hình"
              aria-label="Phụ đề toàn màn hình"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                <path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" />
              </svg>
              <span className="hidden sm:inline">Phụ đề toàn màn hình</span>
              {/* Đang chạy trên điện thoại hẹp: chỉ để biểu tượng, nhường chỗ cho nút Dừng */}
              <span className={isActive ? 'hidden min-[400px]:inline sm:hidden' : 'sm:hidden'}>Chiếu</span>
            </button>
          )}
        </div>

        {/* Điện thoại: chuyển nhanh giữa Xếp chồng / Bản dịch / Câu gốc */}
        <div className="order-last grid w-full grid-cols-3 rounded-lg border border-line bg-white p-0.5 text-xs md:hidden" role="tablist" aria-label="Chế độ xem trên điện thoại">
          {[
            ['both', 'Cả hai'],
            ['translated', 'Bản dịch'],
            ['source', 'Câu gốc'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mobileTab === key}
              onClick={() => setMobileTab(key)}
              className={`min-h-9 rounded-md px-2.5 font-medium transition-colors ${mobileTab === key ? 'bg-ink text-white' : 'text-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Máy tính (md trở lên): mỗi hàng là một cặp cùng số, đoạn gốc bên trái, bản dịch của nó bên phải.
          Chỉ vẽ một bố cục theo cỡ màn hình; lúc chưa biết (vẽ phía máy chủ) thì vẽ cả hai và ẩn bằng CSS. */}
      {desktop !== false && (
        <div className="hidden md:block">
          <div className="grid grid-cols-2 divide-x divide-line border-b border-line bg-white text-xs font-semibold uppercase tracking-wide">
            <div className="px-5 py-2 text-muted">Câu gốc (người nói)</div>
            <div className="px-5 py-2 text-accent-deep">Bản dịch · {targetLangLabel}</div>
          </div>
          <div
            ref={desktopSrcRef}
            onScroll={handleScroll}
            data-testid="cabin-pairs-pane"
            className="h-[420px] overflow-y-auto px-3 py-3 text-[15px] leading-relaxed"
          >
            {!hasContent ? (
              <EmptyState isActive={isActive} side="both" />
            ) : (
              <div className="space-y-2">
                {pairs.map((p, idx) => (
                  <DesktopRow key={p.seg} n={idx + 1} source={p.source} sourceFinal={p.sourceFinal}
                    translated={p.translated} translatedFinal={p.translatedFinal} isActive={isActive} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bố cục điện thoại (< md) */}
      {desktop !== true && (
        <div
          ref={mobileListRef}
          onScroll={handleScroll}
          data-testid="cabin-mobile-pane"
          className="h-[380px] space-y-3 overflow-y-auto px-4 py-3 text-[15px] leading-relaxed md:hidden"
        >
          {!hasContent ? (
            <EmptyState isActive={isActive} side="both" />
          ) : (
            pairs.map((p, idx) => (
              <MobileRow key={p.seg} n={idx + 1} view={mobileTab} source={p.source} sourceFinal={p.sourceFinal}
                translated={p.translated} translatedFinal={p.translatedFinal} />
            ))
          )}
        </div>
      )}

      {/* Nút "Về cuối" xuất hiện khi người dùng cuộn lên xem lại */}
      {!autoScroll && hasContent && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 right-4 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-semibold text-white shadow-lg shadow-ink/20 hover:bg-ink-2"
        >
          ↓ Về cuối
        </button>
      )}
    </section>
  );
}

// Mỗi dòng nhận chữ (không nhận object cặp câu, vốn tạo mới mỗi lần) nên chỉ dòng đổi chữ mới vẽ lại.
const DesktopRow = memo(function DesktopRow({ n, source, sourceFinal, translated, translatedFinal, isActive }) {
  return (
    <div data-testid="cabin-pair" className="grid grid-cols-2 gap-3 rounded-xl border border-line/70 bg-white p-2">
      <p
        data-final={sourceFinal ? 'true' : 'false'}
        className={`rounded-lg px-3 py-2 ${source ? (sourceFinal ? 'bg-paper/70 text-ink' : 'bg-paper/40 text-muted italic') : 'text-muted/60'}`}
      >
        <span className="mr-2 text-xs font-semibold tabular-nums text-muted/80">#{n}</span>
        <span>{source || '…'}</span>
      </p>
      <p
        data-final={translatedFinal ? 'true' : 'false'}
        className={`rounded-lg px-3 py-2 ${translated ? (translatedFinal ? 'bg-accent/8 font-medium text-ink' : 'bg-accent/5 text-ink/80') : 'text-muted/60 italic'}`}
      >
        {translated || (isActive ? 'đang dịch…' : '—')}
      </p>
    </div>
  );
});

const MobileRow = memo(function MobileRow({ n, view, source, sourceFinal, translated, translatedFinal }) {
  if (view === 'source') {
    if (!source) return null;
    return (
      <p
        data-final={sourceFinal ? 'true' : 'false'}
        className={`rounded-lg px-3 py-2 ${sourceFinal ? 'bg-paper text-ink' : 'bg-paper/50 text-muted italic'}`}
      >
        <span className="mr-1.5 text-xs font-semibold tabular-nums text-muted">#{n}</span>
        {source}
      </p>
    );
  }
  if (view === 'translated') {
    if (!translated) return null;
    return (
      <p
        data-final={translatedFinal ? 'true' : 'false'}
        className={`rounded-lg px-3 py-2 ${translatedFinal ? 'bg-accent/10 font-medium text-ink' : 'bg-accent/5 text-muted italic'}`}
      >
        <span className="mr-1.5 text-xs font-semibold tabular-nums text-accent-dark">#{n}</span>
        {translated}
      </p>
    );
  }
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      {source && (
        <p
          data-final={sourceFinal ? 'true' : 'false'}
          className={`text-sm ${sourceFinal ? 'text-muted' : 'text-muted/70 italic'}`}
        >
          <span className="mr-1.5 text-xs font-semibold tabular-nums">#{n}</span>
          {source}
        </p>
      )}
      {translated && (
        <p
          data-final={translatedFinal ? 'true' : 'false'}
          className={`mt-1.5 text-[15px] ${translatedFinal ? 'font-medium text-ink' : 'text-muted italic'}`}
        >
          {translated}
        </p>
      )}
    </div>
  );
});

function EmptyState({ isActive, side }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-4 text-center text-sm text-muted">
      {isActive ? (
        <>
          <p className="font-medium text-ink">Đang lắng nghe âm thanh…</p>
          <p className="mt-1 max-w-xs text-xs text-muted">
            {side === 'translated'
              ? 'Bản dịch sẽ xuất hiện ngay khi người nói bắt đầu câu đầu tiên.'
              : 'Hãy nói vào micro hoặc phát âm thanh từ tab đã chọn.'}
          </p>
        </>
      ) : (
        <>
          <Illustration name="cabin" motion="bob" sizes="200px" className="mb-3 h-auto w-40 sm:w-48" />
          <p className="font-medium text-ink">Chưa có nội dung phiên dịch</p>
          <p className="mt-1 max-w-xs text-xs text-muted">
            Chọn nguồn âm thanh, ngôn ngữ đích rồi bấm <b>Bắt đầu dịch</b>. Bản ghi chỉ lưu trên trình duyệt của bạn.
          </p>
        </>
      )}
    </div>
  );
}

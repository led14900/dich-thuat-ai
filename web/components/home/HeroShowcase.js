'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import LiveDemo from './LiveDemo';

/**
 * Khung minh hoạ đầu trang chủ: luân phiên ba công cụ (dịch tài liệu → Dịch Cabin → lồng tiếng video).
 * Chỉ là hoạt cảnh, không gọi máy chủ. Bấm nút phía trên để xem công cụ khác (dừng tự chuyển).
 * Giảm chuyển động: hiện luôn nội dung đầy đủ, không tự chuyển. Khuất màn hình hoặc tab ẩn: dừng hẹn giờ.
 */
const SCENES = [
  { key: 'doc', label: 'Tài liệu' },
  { key: 'cabin', label: 'Dịch Cabin', short: 'Cabin' },
  { key: 'video', label: 'Lồng tiếng' },
];

const CABIN = [
  ['Thanks everyone for joining today’s call.', 'Cảm ơn mọi người đã tham gia cuộc gọi hôm nay.'],
  ['Let’s review the quarterly numbers first.', 'Trước hết, mình cùng xem lại số liệu quý này.'],
  ['Sales in Vietnam grew by twenty percent.', 'Doanh số tại Việt Nam tăng hai mươi phần trăm.'],
];

const VIDEO = [
  ['Hi everyone, today I’ll show you how to make phở.', 'Chào mọi người, hôm nay mình sẽ hướng dẫn nấu phở.'],
  ['First, roast the onions and ginger until fragrant.', 'Đầu tiên, nướng hành và gừng cho dậy mùi.'],
  ['Then simmer the bones for at least six hours.', 'Sau đó ninh xương ít nhất sáu tiếng.'],
];

const PER_CHAR = 24;
const TICK = 66;
const HOLD = 1600;

function useReduce() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduce(mq.matches);
    const on = (e) => setReduce(e.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduce;
}

function usePaused(ref) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let visible = true, hidden = document.hidden;
    const update = () => setPaused(!visible || hidden);
    const io = 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }) : null;
    if (io && ref.current) io.observe(ref.current);
    const onVis = () => { hidden = document.hidden; update(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, [ref]);
  return paused;
}

/**
 * Gõ lần lượt bản dịch của từng câu: trả { k: câu đang gõ, n: số ký tự đã hiện }.
 * Hết các câu thì gọi onDone (hoặc đứng yên nếu không có).
 */
function useLines(lines, { reduce, paused, onDone }) {
  const [k, setK] = useState(0);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (reduce) { setK(lines.length - 1); setN(lines[lines.length - 1][1].length); return undefined; }
    if (paused) return undefined;
    const len = lines[k][1].length;
    let t;
    if (n < len) t = setTimeout(() => setN(n + Math.round(TICK / PER_CHAR)), n === 0 ? 700 : TICK);
    else if (k < lines.length - 1) t = setTimeout(() => { setK(k + 1); setN(0); }, 900);
    else t = setTimeout(() => onDone?.(), HOLD);
    return () => clearTimeout(t);
  }, [k, n, reduce, paused, lines, onDone]);
  return { k, n: Math.min(n, lines[k][1].length) };
}

function Caret() {
  return <span className="ml-0.5 inline-block h-[1.05em] w-[0.45em] translate-y-[2px] rounded-[1px] bg-accent caret-blink" aria-hidden />;
}

function Bar({ title, status, live }) {
  return (
    <div className="flex items-center gap-1.5 border-b border-line bg-paper px-4 py-2.5">
      <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/70" /><span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/70" /><span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/70" />
      <span className="ml-2 truncate text-xs text-muted">{title}</span>
      <span className={`ml-auto flex shrink-0 items-center gap-1.5 text-[11px] font-semibold ${live ? 'text-ink' : 'text-accent-dark'}`}>
        <span className={`h-1.5 w-1.5 rounded-full bg-accent ${live ? 'live-dot' : ''}`} />{status}
      </span>
    </div>
  );
}

/** Dịch Cabin: thu âm thanh tab cuộc họp, lời gốc hiện trước, bản dịch hiện theo câu. */
function CabinScene({ reduce, paused, onDone }) {
  const { k, n } = useLines(CABIN, { reduce, paused, onDone });
  const secs = 41 + k * 4 + Math.floor(n / 12);
  return (
    <div role="figure" aria-label="Minh hoạ Dịch Cabin: phụ đề dịch trực tiếp cuộc họp">
      <Bar title="Dịch Cabin · Âm thanh tab (Google Meet) · English → Tiếng Việt" status="Đang dịch trực tiếp" live />
      <div className="min-h-[15rem] flex-1 bg-ink p-4 text-[13px] sm:p-5 sm:text-sm">
        <div className="mb-3 flex items-center gap-3" aria-hidden>
          <span className="grid h-8 w-8 place-items-center rounded-full bg-white/10 text-white">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          </span>
          <div className="flex h-6 items-center gap-[3px]">
            {[40, 75, 55, 95, 60, 85, 45, 70, 35, 65, 50, 80, 45].map((h, j) => (
              <span key={j} className="eq-bar w-[3px] rounded-full bg-accent" style={{ height: `${h}%`, animationDelay: `${(j % 5) * -0.18}s` }} />
            ))}
          </div>
        </div>
        <div className="space-y-3">
          {CABIN.slice(0, k + 1).map(([src, dst], j) => (
            <div key={j} className="fade-up space-y-0.5">
              <p className="text-white/50">{src}</p>
              <p className="font-medium text-white">{j < k ? dst : dst.slice(0, n)}{j === k && n < dst.length && <Caret />}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
        <span className="truncate">Phiên <span className="tabular-nums">00:{String(secs).padStart(2, '0')}</span> · Nghe bản dịch: bật</span>
        <span className="shrink-0 font-semibold text-accent-dark">Tính theo phút</span>
      </div>
    </div>
  );
}

/** Lồng tiếng video: khung phát có phụ đề bản dịch, các phần làm cuốn chiếu, chỉnh riêng âm lượng. */
function VideoScene({ reduce, paused, onDone }) {
  const { k, n } = useLines(VIDEO, { reduce, paused, onDone });
  const [src, dst] = VIDEO[k];
  return (
    <div role="figure" aria-label="Minh hoạ lồng tiếng video: phụ đề và giọng đọc bản dịch">
      <Bar title="youtube.com/watch?v=… → Tiếng Việt · Giọng AI" status={k < VIDEO.length - 1 || n < dst.length ? 'Đang lồng tiếng' : 'Phần 1 đã xong'} live={k < VIDEO.length - 1 || n < dst.length} />
      <div className="flex min-h-[15rem] flex-1 flex-col gap-3 p-3 sm:p-4">
        <div className="relative grid min-h-32 flex-1 place-items-center overflow-hidden rounded-lg pb-12 bg-gradient-to-br from-ink via-[#123a63] to-[#0e6f6c]">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15 ring-1 ring-white/30" aria-hidden>
            <svg viewBox="0 0 24 24" className="h-4 w-4 text-white" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
          </span>
          <div className="absolute inset-x-3 bottom-2 text-center text-[11px] leading-snug sm:text-[13px]">
            <p key={'s' + k} className="fade-up text-white/60">{src}</p>
            <p className="mt-0.5 inline-block rounded bg-black/70 px-2 py-0.5 font-medium text-white">{dst.slice(0, n) || '\u00a0'}{n < dst.length && <Caret />}</p>
          </div>
        </div>
        <div className="flex gap-1" aria-hidden>
          <span className="h-1.5 flex-1 rounded-full bg-accent" />
          <span className="progress-active h-1.5 flex-1 rounded-full bg-accent/50" />
          <span className="h-1.5 flex-1 rounded-full bg-line" />
          <span className="h-1.5 flex-1 rounded-full bg-line" />
        </div>
        <div className="grid grid-cols-2 gap-3 text-[11px] text-muted sm:text-xs" aria-hidden>
          {[['Lồng tiếng', 80], ['Nhạc nền', 30]].map(([t, v]) => (
            <div key={t}>
              <div className="flex justify-between"><span>{t}</span><span className="tabular-nums text-ink">{v}%</span></div>
              <div className="mt-1 h-1 rounded-full bg-line"><div className="relative h-full rounded-full bg-accent" style={{ width: `${v}%` }}><span className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-accent shadow" /></div></div>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
        <span className="truncate">Phần 1/4 xong, xem ngay</span>
        <span className="shrink-0 font-semibold text-accent-dark">Tải .srt, .mp4</span>
      </div>
    </div>
  );
}

export default function HeroShowcase() {
  const [scene, setScene] = useState(0);
  const [docRound, setDocRound] = useState(0);
  const [auto, setAuto] = useState(true);
  const box = useRef(null);
  const reduce = useReduce();
  const paused = usePaused(box);
  const next = useCallback(() => {
    const t = (scene + 1) % SCENES.length;
    if (t === 0) setDocRound((r) => r + 1);
    setScene(t);
  }, [scene]);
  const onDone = auto && !reduce ? next : undefined;
  const key = SCENES[scene].key;

  return (
    <div ref={box}>
      {/* Tab dồn trái: chừa góc phải cho linh vật ngồi trên khung (điện thoại hẹp dùng nhãn ngắn). */}
      <div className="mb-3 flex gap-1.5" aria-label="Xem minh hoạ công cụ">
        {SCENES.map((s, j) => (
          <button key={s.key} type="button" aria-pressed={j === scene}
            onClick={() => { setAuto(false); setScene(j); }}
            className={`min-h-11 rounded-full px-3 text-xs sm:px-3.5 font-semibold transition-colors ${j === scene ? 'bg-ink text-white' : 'bg-white/80 text-muted ring-1 ring-line hover:text-ink'}`}>
            {s.short ? <><span className="sm:hidden">{s.short}</span><span className="hidden sm:inline">{s.label}</span></> : s.label}
          </button>
        ))}
      </div>
      {/* Ba cảnh cao bằng nhau (phần thân giãn ra): khung không nhảy cao thấp khi chuyển. */}
      <div className="card relative flex min-h-[22.75rem] flex-col overflow-hidden shadow-xl shadow-ink/5 sm:min-h-[21rem] [&>*]:flex [&>*]:flex-1 [&>*]:flex-col">
        {key === 'doc' && <LiveDemo key={`doc${docRound}`} frameless start={docRound} onDone={onDone} />}
        {key === 'cabin' && <CabinScene key="cabin" reduce={reduce} paused={paused} onDone={onDone} />}
        {key === 'video' && <VideoScene key="video" reduce={reduce} paused={paused} onDone={onDone} />}
      </div>
    </div>
  );
}

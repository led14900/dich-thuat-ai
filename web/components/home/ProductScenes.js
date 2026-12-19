/**
 * Cảnh minh hoạ động cho ba thẻ công cụ trang chủ: linh vật nhỏ (WebP nền trong suốt) + khung HTML/CSS chuyển động.
 * Chỉ dùng transform/opacity (globals.css, nhóm .ps-*); khối khuất màn hình tự dừng (.anim-off), giảm chuyển động
 * thì đứng yên ở trạng thái đã dịch xong. Chữ trong cảnh là trang trí: trình đọc màn hình chỉ đọc nhãn của khung.
 */

const POSE = { doc: [320, 421], cabin: [320, 441], video: [320, 443] };

function Pose({ name, className = '', flip = false, delay = 0 }) {
  const [w, h] = POSE[name];
  return (
    <div className={`pointer-events-none absolute ${className}`}>
      <div className={`h-full ${flip ? '-scale-x-100' : ''}`}>
        <img src={`/img/pose-${name}-lg.webp`} srcSet={`/img/pose-${name}-sm.webp 160w, /img/pose-${name}-lg.webp 320w`} sizes="140px"
          width={w} height={h} alt="" loading="lazy" decoding="async" draggable={false}
          style={{ animationDelay: `${delay}s` }} className="anim-bob h-full w-auto select-none drop-shadow-md" />
      </div>
    </div>
  );
}

const Line = ({ w, c = 'bg-slate-200', write, i = 0 }) => (
  <span className={`block h-[5%] min-h-[3px] rounded-full ${c} ${write ? 'ps-write' : ''}`} style={{ width: w, animationDelay: write ? `${i * 0.22}s` : undefined }} />
);

function DocScene() {
  return (
    <>
      {/* Trang gốc đang được quét */}
      <div className="absolute left-[29%] top-[11%] flex h-[76%] w-[30%] flex-col gap-[6%] overflow-hidden rounded-md bg-white p-[3.5%] shadow-md ring-1 ring-line">
        <span className="w-fit rounded bg-slate-100 px-1 text-[9px] font-bold leading-4 text-slate-500">EN</span>
        <Line w="80%" c="bg-slate-300" /><Line w="95%" /><Line w="70%" />
        <span className="grid h-[18%] grid-cols-2 gap-[3px] rounded-sm">
          <span className="rounded-sm bg-slate-100" /><span className="rounded-sm bg-slate-100" /><span className="rounded-sm bg-slate-100" /><span className="rounded-sm bg-slate-100" />
        </span>
        <Line w="90%" /><Line w="60%" />
        <span className="ps-scan absolute inset-0" aria-hidden>
          <span className="block h-[16%] border-b-2 border-accent bg-gradient-to-b from-transparent to-accent/25" />
        </span>
      </div>
      {/* Mũi tên dịch */}
      <span className="ps-pulse absolute left-[59%] top-[43%] z-10 grid h-[14%] w-auto aspect-square place-items-center rounded-full bg-accent text-white shadow-md">
        <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </span>
      {/* Bản dịch hiện dần từng dòng */}
      <div className="absolute left-[66%] top-[11%] flex h-[76%] w-[30%] flex-col gap-[6%] rounded-md bg-white p-[3.5%] shadow-md ring-1 ring-accent/40">
        <span className="w-fit rounded bg-accent/15 px-1 text-[9px] font-bold leading-4 text-accent-deep">VI</span>
        <Line w="80%" c="bg-accent/70" write i={0} /><Line w="95%" c="bg-accent/35" write i={1} /><Line w="70%" c="bg-accent/35" write i={2} />
        <span className="ps-write grid h-[18%] grid-cols-2 gap-[3px] rounded-sm" style={{ animationDelay: '0.66s' }}>
          <span className="rounded-sm bg-accent/15" /><span className="rounded-sm bg-accent/15" /><span className="rounded-sm bg-accent/15" /><span className="rounded-sm bg-accent/15" />
        </span>
        <Line w="90%" c="bg-accent/35" write i={4} /><Line w="60%" c="bg-accent/35" write i={5} />
      </div>
      <Pose name="doc" flip className="bottom-[4%] left-[2%] h-[58%]" />
    </>
  );
}

function CabinScene() {
  return (
    <>
      <Pose name="cabin" className="bottom-[5%] left-[4%] h-[62%]" delay={-1.6} />
      {/* Sóng âm toả ra từ tai nghe */}
      <span className="absolute left-[25%] top-[38%] h-[20%] aspect-square" aria-hidden>
        {[0, 1, 2].map(k => <span key={k} className="ps-ring absolute inset-0 rounded-full border-2 border-accent/60" style={{ animationDelay: `${k * 0.6}s` }} />)}
      </span>
      <span className="absolute right-[4%] top-[6%] flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[9px] font-bold text-ink shadow-sm ring-1 ring-line">
        <span className="ps-live h-1.5 w-1.5 rounded-full bg-red-500" />TRỰC TIẾP
      </span>
      {/* Lời gốc nghe được */}
      <div className="ps-b1 absolute left-[41%] top-[19%] w-[55%] rounded-xl rounded-bl-sm bg-white p-[2.5%] shadow-md ring-1 ring-line">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-slate-100 px-1 text-[9px] font-bold leading-4 text-slate-500">EN</span>
          <span className="flex h-3 items-center gap-[2px]" aria-hidden>
            {[0.5, 0.9, 0.6, 1, 0.7, 0.4].map((h, k) => <span key={k} className="eq-bar w-[2px] rounded-full bg-slate-400" style={{ height: `${h * 100}%`, animationDelay: `${k * -0.15}s` }} />)}
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-snug text-slate-600 sm:text-[11px]">Hello everyone, let&apos;s get started.</p>
      </div>
      {/* Bản dịch AI đọc lên */}
      <div className="ps-b2 absolute left-[45%] top-[53%] w-[51%] rounded-xl rounded-br-sm bg-accent-dark p-[2.5%] text-white shadow-md">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-white/20 px-1 text-[9px] font-bold leading-4">VI</span>
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11 5 6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>
        </div>
        <p className="mt-1 text-[10px] font-medium leading-snug sm:text-[11px]">Chào mọi người, mình bắt đầu nhé.</p>
      </div>
    </>
  );
}

function VideoScene() {
  return (
    <>
      <div className="absolute left-[4%] top-[9%] h-[70%] w-[70%] overflow-hidden rounded-lg bg-gradient-to-br from-ink via-[#123a63] to-[#0e6f6c] shadow-md">
        <span className="absolute left-[4%] top-[6%] rounded bg-white/15 px-1.5 text-[9px] font-bold leading-4 text-white">EN → VI</span>
        <span className="ps-pulse absolute left-1/2 top-[36%] grid h-[28%] aspect-square -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-accent-dark shadow">
          <svg viewBox="0 0 24 24" className="ml-[8%] h-1/2 w-1/2" fill="currentColor" aria-hidden><path d="M7 5v14l12-7z" /></svg>
        </span>
        {/* Phụ đề đổi qua lại lời gốc và bản dịch */}
        <span className="absolute inset-x-[6%] bottom-[17%] grid text-center text-[10px] font-medium leading-tight text-white sm:text-[11px]">
          <span className="sub-swap col-start-1 row-start-1 mx-auto rounded bg-black/55 px-1.5 py-0.5">Welcome to my channel!</span>
          <span className="sub-swap sub-swap-2 col-start-1 row-start-1 mx-auto rounded bg-black/55 px-1.5 py-0.5 text-[#7ff0e8]">Chào mừng bạn đến với kênh!</span>
        </span>
        <span className="absolute inset-x-[5%] bottom-[7%] h-[4px] overflow-hidden rounded-full bg-white/25">
          <span className="ps-progress block h-full w-full origin-left rounded-full bg-accent" />
        </span>
      </div>
      {/* Sóng lời lồng tiếng dưới khung */}
      <span className="absolute bottom-[6%] left-[6%] flex h-[9%] w-[62%] items-center gap-[3%]" aria-hidden>
        {[0.4, 0.8, 0.55, 1, 0.65, 0.9, 0.45, 0.75, 0.5, 0.95, 0.6, 0.35].map((h, k) => <span key={k} className="eq-bar flex-1 rounded-full bg-accent/60" style={{ height: `${h * 100}%`, animationDelay: `${k * -0.13}s` }} />)}
      </span>
      {/* Nốt nhạc bay lên */}
      {['♪', '♫', '♪'].map((n, k) => (
        <span key={k} className="ps-note absolute text-base font-bold text-accent" style={{ right: `${24 + k * 7}%`, top: `${22 + (k % 2) * 10}%`, animationDelay: `${k * 1.1}s` }} aria-hidden>{n}</span>
      ))}
      <Pose name="video" className="bottom-[4%] right-[2%] h-[60%]" delay={-3.2} />
    </>
  );
}

const SCENES = { doc: DocScene, cabin: CabinScene, video: VideoScene };

export default function ProductScene({ name, label }) {
  const Scene = SCENES[name];
  return (
    <div role="img" aria-label={label} className="relative aspect-[3/2] overflow-hidden rounded-xl bg-gradient-to-br from-paper to-accent/10">
      <div className="dot-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden />
      <div className="absolute inset-0 transition duration-500 group-hover:scale-[1.03]" aria-hidden><Scene /></div>
    </div>
  );
}

import NetworkBg from '@/components/home/NetworkBg';
import { siteUrl } from '@/components/site';
import { DichCabinLogo } from '@/components/dich-cabin/dich-cabin-app-logo-features-and-store-link';

/**
 * Các sản phẩm trong hệ sinh thái. Sửa tên/mô tả ngay trong mảng này.
 * href ngoài trang mở tab mới; `apk` = nút tải APK Dịch Cabin (chưa có file thì sang trang /dich-cabin).
 */
const PRODUCTS = [
  { key: 'dich', name: 'Dịch AI', host: null /* tên miền thật của trang, lấy lúc chạy */, desc: 'Dịch tài liệu giữ nguyên định dạng, phiên dịch trực tiếp trên trình duyệt, lồng tiếng video. Trả theo mức dùng.', icon: 'dichai', here: true },
  { key: 'cabin', name: 'Dịch Cabin', host: 'App Android', desc: 'Phiên dịch giọng nói trực tiếp, hội thoại 2 chiều, chép lời và biên bản cuộc họp, camera dịch chữ.', apk: true },
  { key: 'proxyai', name: 'ProxyAI', host: 'proxyai.mailpilot.vn', href: 'https://proxyai.mailpilot.vn', desc: 'API chuẩn OpenAI: một API key gọi được cả GPT lẫn Gemini để chat, tạo ảnh, video, nhạc, giọng đọc. Tính theo $, không thuê bao.', icon: 'api' },
  { key: 'cleanai', name: 'CleanAI', host: 'Google Play', href: 'https://play.google.com/store/apps/details?id=vn.airender.cleanai', img: '/apps/cleanai.png', desc: 'Kiểm tra văn bản, tệp và ảnh có dấu hiệu do AI tạo ra; đọc và gắn metadata cho ảnh ngay trên điện thoại.', play: true },
  { key: 'lichvansu', name: 'Lịch Vạn Sự AI', host: 'Google Play', href: 'https://play.google.com/store/apps/details?id=vn.airender.lichvansu', img: '/apps/lichvansu.png', desc: 'Lịch âm dương, ngày tốt xấu, giờ hoàng đạo, lá số Bát tự, phong thủy; trợ lý AI luận giải dễ hiểu.', play: true },
  { key: 'ebook', name: 'Ebook Studio Reader', host: 'Google Play', href: 'https://play.google.com/store/apps/details?id=vn.ebookstudio.reader', img: '/apps/ebookreader.png', desc: 'Đọc và nghe sách tiếng Việt: EPUB, sách nói giọng tự nhiên, chế độ e-ink, đồng bộ với Ebook Studio trên máy tính.', play: true },
  { key: 'airender', name: 'Airender', host: 'airender.vn', href: 'https://airender.vn', desc: 'Trang chủ Airender, nơi tập hợp các sản phẩm AI của nhóm.', icon: 'spark' },
  { key: 'mailpilot', name: 'Mailpilot', host: 'mailpilot.vn', href: 'https://mailpilot.vn', desc: 'Công cụ email trong hệ sinh thái Airender.', icon: 'mail' },
  { key: 'tapgo', name: 'Tập gõ 10 ngón', host: 'tapgo10ngon.com', href: 'https://tapgo10ngon.com', desc: 'Luyện gõ bàn phím 10 ngón, gõ nhanh và chính xác hơn mỗi ngày.', icon: 'keyboard' },
];

const PATHS = {
  doc: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4',
  // Biểu tượng Dịch AI dạng nét: chữ D thoại + chấm dấu nặng.
  dichai: 'M5 3.5h6.5a7.5 7.5 0 0 1 0 15H8.5L5 21zM17.5 20a.9.9 0 1 1 0 1.8a.9.9 0 1 1 0-1.8z',
  api: 'M8 9l-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M7 14h10',
  arrow: 'M7 17L17 7M9 7h8v8',
  down: 'M12 4v12M6 11l6 6 6-6M5 20h14',
  phone: 'M8 3h8v18H8zM11 18h2',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2 2 4-4',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M9 14h2M13 14h2M9 17h2',
  book: 'M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1zM12 6v14',
  play: 'M6 4l13 8-13 8z',
};
const Svg = ({ d, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);


/* Sơ đồ "trục và nan hoa": Airender ở giữa, các sản phẩm xung quanh, gói dữ liệu chạy hai chiều trên dây nối.
   SVG + CSS có sẵn (net-flow, net-pulse, orbit): điện thoại tự tắt chuyển động, cuộn khỏi màn hình thì dừng (anim-off). */
const HUB = [500, 150];
const SIDE = [
  ['Dịch AI', 'dichai', 210, 45], ['Dịch Cabin', 'phone', 190, 115], ['ProxyAI', 'api', 190, 185], ['CleanAI', 'shield', 210, 255],
  ['Lịch Vạn Sự AI', 'calendar', 790, 30], ['Ebook Reader', 'book', 770, 90], ['Mailpilot', 'mail', 760, 150], ['Tập gõ 10 ngón', 'keyboard', 770, 210], ['airender.vn', 'spark', 790, 270],
];
const wire = ([x, y]) => {
  const [hx, hy] = HUB; const dir = x < hx ? -1 : 1;
  const sx = hx + dir * 46, ex = x - dir * 26;
  return `M${sx},${hy} C${sx + dir * 120},${hy} ${ex - dir * 120},${y} ${ex},${y}`;
};
const wireBack = ([x, y]) => {
  const [hx, hy] = HUB; const dir = x < hx ? -1 : 1;
  const sx = hx + dir * 46, ex = x - dir * 26;
  return `M${ex},${y} C${ex - dir * 120},${y} ${sx + dir * 120},${hy} ${sx},${hy}`;
};
const spin = { transformBox: 'fill-box', transformOrigin: 'center' };

function HubDiagram() {
  return (
    <svg viewBox="0 0 1000 300" className="reveal mx-auto mt-8 hidden w-full max-w-4xl sm:block" role="img" aria-label="Các sản phẩm kết nối về Airender">
      <defs>
        <linearGradient id="eco-hub" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0e9f9a" /><stop offset="1" stopColor="#13315c" /></linearGradient>
        <radialGradient id="eco-glow"><stop offset="0" stopColor="#0e9f9a" stopOpacity=".35" /><stop offset="1" stopColor="#0e9f9a" stopOpacity="0" /></radialGradient>
      </defs>
      {/* Dây nối nền */}
      <g fill="none" stroke="#0b2545" strokeOpacity=".12" strokeWidth="1.5" strokeDasharray="3 5">
        {SIDE.map(([n, , x, y]) => <path key={n} d={wire([x, y])} />)}
      </g>
      {/* Gói dữ liệu: đi ra (ngọc) và quay về (xanh đậm) */}
      <g fill="none" strokeWidth="3" strokeLinecap="round">
        {SIDE.map(([n, , x, y], k) => (
          <g key={n}>
            <path className="net-flow" pathLength="100" stroke="#0e9f9a" d={wire([x, y])} style={{ animationDelay: `${(k * 0.45) % 4}s`, animationDuration: '3.2s' }} />
            <path className="net-flow" pathLength="100" stroke="#13315c" strokeOpacity=".55" d={wireBack([x, y])} style={{ animationDelay: `${(1.6 + k * 0.45) % 4}s`, animationDuration: '3.6s' }} />
          </g>
        ))}
      </g>
      {/* Trục giữa */}
      <circle className="net-pulse" cx={HUB[0]} cy={HUB[1]} r="80" fill="url(#eco-glow)" />
      <circle className="orbit" style={spin} cx={HUB[0]} cy={HUB[1]} r="58" fill="none" stroke="#0e9f9a" strokeOpacity=".45" strokeWidth="1.5" strokeDasharray="2 9" strokeLinecap="round" />
      <g className="orbit-rev" style={{ ...spin, animationDuration: '22s' }}>
        <circle cx={HUB[0]} cy={HUB[1]} r="70" fill="none" stroke="transparent" />
        <circle cx={HUB[0] + 70} cy={HUB[1]} r="4" fill="#0e9f9a" />
        <circle cx={HUB[0] - 70} cy={HUB[1]} r="3" fill="#13315c" fillOpacity=".5" />
      </g>
      <circle cx={HUB[0]} cy={HUB[1]} r="44" fill="url(#eco-hub)" />
      <g transform={`translate(${HUB[0] - 14} ${HUB[1] - 22}) scale(1.15)`} fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS.spark} /></g>
      <text x={HUB[0]} y={HUB[1] + 22} textAnchor="middle" fill="#fff" fontSize="12" fontWeight="700">Airender</text>
      {/* Các nút sản phẩm */}
      {SIDE.map(([n, icon, x, y], k) => {
        const left = x < HUB[0];
        return (
          <g key={n}>
            <circle className="net-pulse" style={{ animationDelay: `${(k * 0.45 + 1.4) % 4}s` }} cx={x} cy={y} r="32" fill="url(#eco-glow)" />
            <circle cx={x} cy={y} r="24" fill="#fff" stroke="#0e9f9a" strokeOpacity=".35" strokeWidth="1.5" />
            <g transform={`translate(${x - 12} ${y - 12})`} fill="none" stroke="#096a67" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[icon]} /></g>
            <text x={left ? x - 40 : x + 40} y={y + 5} textAnchor={left ? 'end' : 'start'} fill="#0b2545" fontSize="15" fontWeight="600">{n}</text>
          </g>
        );
      })}
    </svg>
  );
}

const mb = (n) => `${(n / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;

// Trang chủ chỉ hiện vài sản phẩm đầu; còn lại mở bằng nút Xem thêm cho gọn.
const SHOWN = 3;

function Card({ p, k, apk, apkUrl, reveal }) {
  const cabin = p.key === 'cabin';
  const href = p.apk ? (apk ? apkUrl : '/dich-cabin') : p.here ? '/' : p.href;
  const ext = !!p.href && !p.here;
  const action = p.here ? 'Bạn đang ở đây' : p.play ? 'Tải trên Google Play' : p.apk ? (apk ? `Tải APK · ${mb(apk.size)}` : 'Xem giới thiệu') : 'Truy cập';
  return (
    <a
      key={p.key}
      href={href}
      {...(ext ? { target: '_blank', rel: 'noopener' } : {})}
      {...(p.apk && apk ? { download: 'DichCabin.apk' } : {})}
      aria-current={p.here ? 'page' : undefined}
      style={{ '--d': `${k * 70}ms` }}
      className={`${reveal ? 'reveal ' : ''}group relative flex flex-col overflow-hidden rounded-2xl border p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg ${cabin ? 'border-[#0B1220] bg-[#0B1220] text-white hover:shadow-[#2563EB]/20' : p.here ? 'border-accent/40 bg-accent/5' : 'border-line bg-white hover:border-accent/50'}`}
    >
      {/* Vệt sáng chạy dọc mép trên khi rê chuột: "đường truyền" vào sản phẩm */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 origin-left scale-x-0 bg-gradient-to-r from-accent via-[#60A5FA] to-ink-2 transition-transform duration-500 group-hover:scale-x-100" />
      <div className="flex items-center gap-3">
        {cabin
          ? <DichCabinLogo size={44} className="shrink-0 rounded-xl" />
          : p.img
          ? <img src={p.img} alt="" width={44} height={44} loading="lazy" decoding="async" className="h-11 w-11 shrink-0 rounded-xl shadow-sm ring-1 ring-black/5 transition-transform duration-300 group-hover:scale-105" />
          : <span style={{ '--d': `${k * 600}ms` }} className={`icon-tile grid h-11 w-11 shrink-0 place-items-center rounded-xl ${p.here ? 'bg-accent text-white' : 'bg-accent/10 text-accent-deep group-hover:bg-accent group-hover:text-white'} transition-colors`}><Svg d={PATHS[p.icon]} /></span>}
        <div className="min-w-0">
          <h3 className="font-semibold">{p.name}</h3>
          <div className={`flex items-center gap-1.5 truncate text-xs ${cabin ? 'text-slate-300' : 'text-muted'}`}><span aria-hidden className={`live-dot h-1.5 w-1.5 shrink-0 rounded-full ${cabin ? 'bg-[#2DD4BF]' : 'bg-accent'}`} />{p.play && <Svg d={PATHS.play} className="h-3 w-3" />}{p.here ? new URL(siteUrl()).host : p.host}</div>
        </div>
        {cabin && <span className="badge ml-auto bg-white/10 text-[#7dd3fc]">Mới</span>}
      </div>
      <p className={`mt-3 flex-1 text-sm ${cabin ? 'text-slate-300' : 'text-muted'}`}>{p.desc}</p>
      <span className={`mt-4 inline-flex items-center gap-1.5 text-sm font-semibold ${cabin ? 'text-[#7dd3fc]' : p.here ? 'text-accent-deep' : 'text-accent-dark'}`}>
        {action}
        {!p.here && <Svg d={p.apk && apk ? PATHS.down : PATHS.arrow} className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />}
      </span>
    </a>
  );
}

export default function Ecosystem({ apk, apkUrl }) {
  return (
    <section id="he-sinh-thai" className="relative scroll-mt-20 overflow-hidden border-t border-line bg-white">
      <NetworkBg className="opacity-60 [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      <div className="wrap relative py-14 sm:py-20">
        <h2 className="reveal text-center text-3xl font-bold">Hệ sinh thái Airender<span className="h-bar" /></h2>
        <p className="reveal mx-auto mt-3 max-w-2xl text-center text-muted">Dịch AI là một phần trong bộ công cụ AI cho người Việt: website, API và ứng dụng Android. Dùng thêm các sản phẩm khác cùng nhóm phát triển.</p>
        <HubDiagram />
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.slice(0, SHOWN).map((p, k) => <Card key={p.key} p={p} k={k} apk={apk} apkUrl={apkUrl} reveal />)}
        </div>
        {PRODUCTS.length > SHOWN && (
          <details className="group mt-5">
            {/* Không cần JS: bấm để mở các sản phẩm còn lại, bấm lần nữa để thu gọn. */}
            <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-full border border-line bg-white px-5 text-sm font-semibold text-accent-dark transition hover:border-accent/50 [&::-webkit-details-marker]:hidden">
              <span className="group-open:hidden">Xem thêm {PRODUCTS.length - SHOWN} sản phẩm</span>
              <span className="hidden group-open:inline">Thu gọn</span>
              <Svg d="M6 9l6 6 6-6" className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {PRODUCTS.slice(SHOWN).map((p, k) => <Card key={p.key} p={p} k={k} apk={apk} apkUrl={apkUrl} />)}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}

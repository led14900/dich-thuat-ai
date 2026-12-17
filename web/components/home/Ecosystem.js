import { DichCabinLogo } from '@/components/dich-cabin/dich-cabin-app-logo-features-and-store-link';

/**
 * Các sản phẩm trong hệ sinh thái. Sửa tên/mô tả ngay trong mảng này.
 * href ngoài trang mở tab mới; `apk` = nút tải APK Dịch Cabin (chưa có file thì sang trang /dich-cabin).
 */
const PRODUCTS = [
  { key: 'dich', name: 'Dịch AI', host: 'dich.airender.vn', desc: 'Dịch PDF, Word, ảnh scan giữ nguyên bố cục, bảng và công thức. Trả credit theo token thực dùng.', icon: 'doc', here: true },
  { key: 'cabin', name: 'Dịch Cabin', host: 'App Android', desc: 'Phiên dịch giọng nói trực tiếp, hội thoại 2 chiều, chép lời và biên bản cuộc họp, camera dịch chữ.', apk: true },
  { key: 'proxyai', name: 'ProxyAI', host: 'proxyai.mailpilot.vn', href: 'https://proxyai.mailpilot.vn', desc: 'API chuẩn OpenAI: một API key gọi được cả GPT lẫn Gemini để chat, tạo ảnh, video, nhạc, giọng đọc. Tính theo $, không thuê bao.', icon: 'api' },
  { key: 'airender', name: 'Airender', host: 'airender.vn', href: 'https://airender.vn', desc: 'Trang chủ Airender, nơi tập hợp các sản phẩm AI của nhóm.', icon: 'spark' },
  { key: 'mailpilot', name: 'Mailpilot', host: 'mailpilot.vn', href: 'https://mailpilot.vn', desc: 'Công cụ email trong hệ sinh thái Airender.', icon: 'mail' },
  { key: 'tapgo', name: 'Tập gõ 10 ngón', host: 'tapgo10ngon.com', href: 'https://tapgo10ngon.com', desc: 'Luyện gõ bàn phím 10 ngón, gõ nhanh và chính xác hơn mỗi ngày.', icon: 'keyboard' },
];

const PATHS = {
  doc: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4',
  api: 'M8 9l-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M7 14h10',
  arrow: 'M7 17L17 7M9 7h8v8',
  down: 'M12 4v12M6 11l6 6 6-6M5 20h14',
};
const Svg = ({ d, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

const mb = (n) => `${(n / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;

export default function Ecosystem({ apk, apkUrl }) {
  return (
    <section id="he-sinh-thai" className="scroll-mt-20 border-t border-line bg-white">
      <div className="wrap py-14 sm:py-20">
        <h2 className="reveal text-center text-3xl font-bold">Hệ sinh thái Airender<span className="h-bar" /></h2>
        <p className="reveal mx-auto mt-3 max-w-2xl text-center text-muted">Dịch AI là một phần trong bộ công cụ AI cho người Việt. Dùng thêm các sản phẩm khác cùng nhóm phát triển.</p>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.map((p, k) => {
            const cabin = p.key === 'cabin';
            const href = p.apk ? (apk ? apkUrl : '/dich-cabin') : p.here ? '/' : p.href;
            const ext = !!p.href && !p.here;
            const action = p.here ? 'Bạn đang ở đây' : p.apk ? (apk ? `Tải APK · ${mb(apk.size)}` : 'Xem giới thiệu') : 'Truy cập';
            return (
              <a
                key={p.key}
                href={href}
                {...(ext ? { target: '_blank', rel: 'noopener' } : {})}
                {...(p.apk && apk ? { download: 'DichCabin.apk' } : {})}
                aria-current={p.here ? 'page' : undefined}
                style={{ '--d': `${k * 70}ms` }}
                className={`reveal group flex flex-col rounded-2xl border p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg ${cabin ? 'border-[#0B1220] bg-[#0B1220] text-white hover:shadow-[#2563EB]/20' : p.here ? 'border-accent/40 bg-accent/5' : 'border-line bg-white hover:border-accent/50'}`}
              >
                <div className="flex items-center gap-3">
                  {cabin
                    ? <DichCabinLogo size={44} className="shrink-0 rounded-xl" />
                    : <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${p.here ? 'bg-accent text-white' : 'bg-accent/10 text-accent-deep group-hover:bg-accent group-hover:text-white'} transition-colors`}><Svg d={PATHS[p.icon]} /></span>}
                  <div className="min-w-0">
                    <h3 className="font-semibold">{p.name}</h3>
                    <div className={`truncate text-xs ${cabin ? 'text-slate-300' : 'text-muted'}`}>{p.host}</div>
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
          })}
        </div>
      </div>
    </section>
  );
}

import { BRAND_LOGOS } from '@/components/brandLogos';

/**
 * Trang chủ: Dịch AI chạy cùng định dạng file và nền tảng nào. Logo nền tảng là SVG nhúng (simple-icons),
 * định dạng file là biểu tượng tự vẽ. Các ô trôi nhẹ lệch nhịp (float-y, tắt trên điện thoại và khi giảm chuyển động).
 */

function Logo({ name, size = 24 }) {
  const l = BRAND_LOGOS[name];
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="shrink-0">
      <path d={l.path} fill={l.hex} />
    </svg>
  );
}

/** Biểu tượng định dạng file: ô bo góc màu, ghi đuôi file. */
function FileIcon({ ext, color }) {
  return (
    <span aria-hidden className="grid h-7 w-9 shrink-0 place-items-center rounded-md text-[10px] font-bold tracking-wide text-white" style={{ background: color }}>
      {ext}
    </span>
  );
}

const GROUPS = [
  {
    title: 'Dịch tài liệu',
    items: [
      [<FileIcon key="i" ext="PDF" color="#e5252a" />, 'PDF, cả bản scan'],
      [<FileIcon key="i" ext="DOCX" color="#2b579a" />, 'Word'],
      [<FileIcon key="i" ext="JPG" color="#0e9f9a" />, 'Ảnh chụp, ảnh scan'],
    ],
  },
  {
    title: 'Dịch Cabin',
    items: [
      [<Logo key="i" name="zoom" />, 'Zoom'],
      [<Logo key="i" name="meet" />, 'Google Meet'],
      [<Logo key="i" name="youtube" />, 'YouTube'],
      [<Logo key="i" name="tiktok" />, 'Livestream TikTok'],
      [<Logo key="i" name="facebook" />, 'Livestream Facebook'],
    ],
  },
  {
    title: 'Lồng tiếng video',
    items: [
      [<Logo key="i" name="youtube" />, 'Link YouTube'],
      [<FileIcon key="i" ext="MP4" color="#13315c" />, 'File video của bạn'],
    ],
  },
];

const BASE = [
  [<Logo key="i" name="gmail" size={18} />, 'Đăng nhập bằng Gmail'],
  [<Logo key="i" name="chrome" size={18} />, 'Chạy trên trình duyệt'],
  [<Logo key="i" name="android" size={18} />, 'App Android Dịch Cabin'],
];

export default function Platforms() {
  let n = 0;
  return (
    <section className="wrap py-14 sm:py-20">
      <h2 className="reveal text-center text-3xl font-bold">Dùng cùng công cụ bạn quen<span className="h-bar" /></h2>
      <div className="mt-10 grid gap-5 md:grid-cols-3">
        {GROUPS.map((g, k) => (
          <div key={g.title} className="reveal card p-5" style={{ '--d': `${k * 110}ms` }}>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-accent-deep">{g.title}</h3>
            <ul className="mt-4 flex flex-wrap gap-2">
              {g.items.map(([icon, label]) => (
                <li key={label} className="float-y flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm font-medium shadow-sm"
                  style={{ animationDelay: `${(n++ % 7) * -0.6}s` }}>
                  {icon}{label}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <ul className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted">
        {BASE.map(([icon, label]) => <li key={label} className="flex items-center gap-2">{icon}{label}</li>)}
      </ul>
      <p className="mt-4 text-center text-xs text-muted/80">
        Tên và logo thuộc chủ sở hữu tương ứng. Dịch AI không liên kết với các hãng này.
      </p>
    </section>
  );
}

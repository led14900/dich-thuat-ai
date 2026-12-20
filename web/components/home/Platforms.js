import { BRAND_LOGOS } from '@/components/brandLogos';

/**
 * Định dạng file và nền tảng mỗi công cụ dùng được, hiện ngay trong thẻ công cụ ở trang chủ.
 * Logo nền tảng là SVG nhúng (simple-icons), định dạng file là biểu tượng tự vẽ.
 */

function Logo({ name, size = 18 }) {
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
    <span aria-hidden className="grid h-5 w-8 shrink-0 place-items-center rounded text-[9px] font-bold tracking-wide text-white" style={{ background: color }}>
      {ext}
    </span>
  );
}

const GROUPS = {
  doc: {
    items: [
      [<FileIcon key="i" ext="PDF" color="#e5252a" />, 'PDF, cả bản scan'],
      [<FileIcon key="i" ext="DOCX" color="#2b579a" />, 'Word'],
      [<FileIcon key="i" ext="JPG" color="#0e9f9a" />, 'Ảnh chụp, ảnh scan'],
    ],
  },
  cabin: {
    items: [
      [<Logo key="i" name="zoom" />, 'Zoom'],
      [<Logo key="i" name="meet" />, 'Google Meet'],
      [<Logo key="i" name="youtube" />, 'YouTube'],
      [<Logo key="i" name="tiktok" />, 'TikTok Live'],
      [<Logo key="i" name="facebook" />, 'Facebook Live'],
    ],
  },
  video: {
    items: [
      [<Logo key="i" name="youtube" />, 'Link YouTube'],
      [<FileIcon key="i" ext="MP4" color="#13315c" />, 'File video của bạn'],
    ],
  },
};

const BASE = [
  [<Logo key="i" name="gmail" size={18} />, 'Đăng nhập bằng Gmail'],
  [<Logo key="i" name="chrome" size={18} />, 'Chạy trên trình duyệt'],
  [<Logo key="i" name="android" size={18} />, 'App Android Dịch Cabin'],
];

/** Hàng "Dùng với" trong thẻ công cụ. */
export function PlatformChips({ k }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Dùng với">
      {GROUPS[k].items.map(([icon, label]) => (
        <li key={label} className="flex items-center gap-1.5 rounded-lg border border-line bg-white px-2 py-1 text-xs font-medium">{icon}{label}</li>
      ))}
    </ul>
  );
}

/** Dòng nền tảng chung dưới ba thẻ công cụ. */
export function PlatformBase() {
  return (
    <ul className="mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted">
      {BASE.map(([icon, label]) => <li key={label} className="flex items-center gap-2">{icon}{label}</li>)}
    </ul>
  );
}

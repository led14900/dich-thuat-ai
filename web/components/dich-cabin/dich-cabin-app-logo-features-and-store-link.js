import { useId } from 'react';

// Thông tin dùng chung của app Android "Dịch Cabin": logo, link Google Play, danh sách tính năng.
// Dùng ở banner trang chủ và trang giới thiệu /dich-cabin.

// Khi app đã lên Google Play: dán link vào đây, nút "Sắp có trên Google Play" tự thành "Tải trên Google Play".
// Ví dụ: 'https://play.google.com/store/apps/details?id=vn.dichcabin.app'
export const DICH_CABIN_PLAY_URL = '';

export const DICH_CABIN_FEATURES = [
  ['Dịch giọng nói trực tiếp', 'Nói tiếng nào cũng được, app đọc to bản dịch ngay, như có phiên dịch cabin bên cạnh.'],
  ['Hội thoại 2 chiều', 'Hai người hai thứ tiếng nói chuyện qua một chiếc điện thoại.'],
  ['Chép lời cuộc họp', 'Ghi lại cả buổi họp, tách theo người nói, kèm bản dịch.'],
  ['Biên bản họp', 'Tóm tắt nội dung, quyết định và việc cần làm, sẵn sàng gửi đi.'],
  ['Camera dịch chữ', 'Đưa camera vào biển hiệu, thực đơn, tài liệu tiếng Trung, Nhật, Hàn, Anh và đọc bản dịch tiếng Việt.'],
  ['Chép lời file ghi âm', 'Chọn file ghi âm có sẵn, nhận lại văn bản và bản dịch.'],
];

/** Logo Dịch Cabin: cùng hình với biểu tượng app (2 bong bóng thoại + sóng âm). */
export function DichCabinLogo({ size = 64, className = '' }) {
  // Logo hiện nhiều lần trên một trang (banner, thẻ hệ sinh thái): id gradient riêng cho mỗi bản.
  const gradId = `dc-grad${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 108 108" className={className} role="img" aria-label="Logo Dịch Cabin">
      <defs>
        <linearGradient id={gradId} x1="24" y1="37" x2="70" y2="85" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2563EB" /><stop offset="1" stopColor="#14B8A6" />
        </linearGradient>
      </defs>
      <rect width="108" height="108" rx="24" fill="#0B1220" />
      <g transform="translate(54 54) scale(0.82) translate(-54 -54)">
        <path d="M49,23 H75 A9,9 0 0 1 84,32 V66 L74,59 H49 A9,9 0 0 1 40,50 V32 A9,9 0 0 1 49,23 Z" fill="none" stroke="#60A5FA" strokeWidth="4" strokeLinejoin="round" />
        <path d="M34,37 H60 A10,10 0 0 1 70,47 V67 A10,10 0 0 1 60,77 H36 L24,85 V47 A10,10 0 0 1 34,37 Z" fill={`url(#${gradId})`} />
        <path d="M37,52 V62 M47,46 V68 M57,50 V64" stroke="#fff" strokeWidth="6" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  );
}

/** Nút Google Play: có link thì mở trang Play, chưa có thì hiện "Sắp có" (không bấm được). */
export function DichCabinPlayButton({ className = '' }) {
  const icon = (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 2.8v18.4c0 .5.5.8 1 .6l15.6-9.2c.4-.3.4-.9 0-1.2L5 2.2c-.5-.2-1 .1-1 .6Z" /></svg>
  );
  if (DICH_CABIN_PLAY_URL) {
    return (
      <a href={DICH_CABIN_PLAY_URL} target="_blank" rel="noopener" className={`btn bg-white px-5 py-3 text-base text-[#0B1220] hover:bg-slate-100 ${className}`}>
        {icon}Tải trên Google Play
      </a>
    );
  }
  return (
    <span className={`btn cursor-default border border-white/25 bg-white/10 px-5 py-3 text-base text-white ${className}`} aria-disabled="true">
      {icon}Sắp có trên Google Play
    </span>
  );
}

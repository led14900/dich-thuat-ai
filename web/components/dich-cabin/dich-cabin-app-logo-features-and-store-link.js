// Thông tin dùng chung của app Android "Dịch Cabin": logo, link Google Play, danh sách tính năng.
// Dùng ở banner trang chủ và trang giới thiệu /dich-cabin.

// Khi app đã lên Google Play: dán link vào đây, banner tự hiện nút "Tải trên Google Play" (chưa có link thì chỉ có dòng chữ nhỏ "Sắp có trên Google Play").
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

/** Logo Dịch Cabin "Tai nghe cabin": cùng hình với biểu tượng app. Xanh ngọc = bản dịch, giọt hổ phách = lời nói. */
export function DichCabinLogo({ size = 64, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="Logo Dịch Cabin">
      <rect width="64" height="64" rx="14.4" fill="#0C1B1A" />
      <path fill="#7FE3CF" d="M14.84 34.34V28.1A14.04 14.04 0 0 1 28.88 14.06H35.12A14.04 14.04 0 0 1 49.16 28.1V34.34H43.7V28.1A8.58 8.58 0 0 0 35.12 19.52H28.88A8.58 8.58 0 0 0 20.3 28.1V34.34ZM16.4 32H17.18A4.68 4.68 0 0 1 21.86 36.68V45.26A4.68 4.68 0 0 1 17.18 49.94H16.4A4.68 4.68 0 0 1 11.72 45.26V36.68A4.68 4.68 0 0 1 16.4 32ZM46.82 32H47.6A4.68 4.68 0 0 1 52.28 36.68V45.26A4.68 4.68 0 0 1 47.6 49.94H46.82A4.68 4.68 0 0 1 42.14 45.26V36.68A4.68 4.68 0 0 1 46.82 32Z" />
      <path fill="#FFB23E" d="M32 28.88A7.8 7.8 0 0 1 32 44.48H24.2V36.68A7.8 7.8 0 0 1 32 28.88Z" />
    </svg>
  );
}
/** Nút Google Play: chỉ hiện khi đã có link (chưa có thì không render, tránh nút giả không bấm được). */
export function DichCabinPlayButton({ className = '' }) {
  const icon = (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 2.8v18.4c0 .5.5.8 1 .6l15.6-9.2c.4-.3.4-.9 0-1.2L5 2.2c-.5-.2-1 .1-1 .6Z" /></svg>
  );
  if (!DICH_CABIN_PLAY_URL) return null;
  return (
    <a href={DICH_CABIN_PLAY_URL} target="_blank" rel="noopener" className={`btn bg-white px-5 py-3 text-base text-[#0C1B1A] hover:bg-slate-100 ${className}`}>
      {icon}Tải trên Google Play
    </a>
  );
}

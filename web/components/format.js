export const MICRO = 1_000_000;

/** 1234567 micro → "1,2346" credit. Hiện đủ 4 số lẻ vì một trang thường chỉ vài phần nghìn. */
export function credit(micro, digits = 4) {
  const v = (micro || 0) / MICRO;
  return v.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: digits });
}

export function usd(n) {
  return '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

export function num(n) {
  return Number(n || 0).toLocaleString('vi-VN');
}

export function dt(s) {
  if (!s) return '';
  const d = new Date(s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

export const STATUS = {
  queued: ['Đang chờ', 'bg-slate-100 text-slate-700'],
  running: ['Đang dịch', 'bg-blue-50 text-blue-700'],
  done: ['Hoàn tất', 'bg-emerald-50 text-emerald-700'],
  failed: ['Lỗi', 'bg-red-50 text-red-700'],
  cancelled: ['Đã huỷ', 'bg-slate-100 text-slate-600'],
  out_of_credit: ['Hết credit', 'bg-amber-50 text-amber-800'],
};

export const KIND = { pdf: 'PDF', image: 'Ảnh', docx: 'Word', text: 'Văn bản' };

export const MODE_LABEL = {
  bilingual: 'Song ngữ xen kẽ',
  'two-column': 'Song ngữ 2 cột',
  clean: 'Chỉ bản dịch',
};

export const LEDGER_KIND = {
  signup_bonus: 'Tặng khi đăng ký',
  admin_adjust: 'Điều chỉnh bởi admin',
  topup: 'Nạp credit',
  charge: 'Phí dịch',
  refund: 'Hoàn tiền',
};

export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME || 'Dịch AI';

export const MICRO = 1_000_000;

/** 1234567 micro → "1,2346" credit. Hiện đủ 4 số lẻ vì một trang thường chỉ vài phần nghìn. */
export function credit(micro, digits = 4) {
  let v = (Number(micro) || 0) / MICRO;
  // Số khác 0 mà làm tròn thành 0 (VD 0,0031 với 2 số lẻ) thì hiện thêm số lẻ, tối đa 6 (đơn vị micro).
  let max = digits;
  while (max < 6 && v !== 0 && Math.abs(v) < 0.5 * 10 ** -max) max++;
  if (v === 0) v = 0; // bỏ "-0"
  return v.toLocaleString('vi-VN', { minimumFractionDigits: Math.min(2, max), maximumFractionDigits: max });
}

/*
 * Cách hiện credit thống nhất trên giao diện khách:
 * - Số dư (và tổng tiền lớn như số nạp): 2 số lẻ → balance(micro) = "1,23 credit".
 * - Giá/phí (mỗi trang, mỗi phút, phí một job, một dòng sổ cái): 4 số lẻ → price(micro) = "0,0123 credit".
 * Luôn viết chữ "credit" (không "cr"). Truyền { unit: false } khi chỗ hiện đã có chữ "credit" riêng.
 */
export function balance(micro, { unit = true } = {}) {
  const s = credit(micro, 2);
  return unit ? `${s} credit` : s;
}

export function price(micro, { unit = true } = {}) {
  const s = credit(micro, 4);
  return unit ? `${s} credit` : s;
}

export function usd(n) {
  return '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

export function num(n) {
  return Number(n || 0).toLocaleString('vi-VN');
}

/** Dung lượng file: 0 KB, 1 KB (dưới 1 KB vẫn là 1 KB), 12,3 MB, 1,25 GB. */
export function sizeLabel(v) {
  const b = Number(v);
  if (!Number.isFinite(b) || b <= 0) return '0 KB';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024)).toLocaleString('vi-VN')} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;
  return `${(b / 1024 ** 3).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} GB`;
}

/** Giờ SQLite "2025-01-02 03:04:05" là UTC; chuỗi ISO đã có múi giờ thì giữ nguyên. */
export function parseUtc(s) {
  if (!s) return NaN;
  s = String(s);
  return Date.parse(/([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
}

export function dt(s) {
  if (!s) return '';
  const d = new Date(parseUtc(s));
  if (Number.isNaN(d.getTime())) return '';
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

export const KIND = { pdf: 'PDF', image: 'Ảnh', docx: 'Word', text: 'Văn bản', video: 'Video' };

/** Trang xem của một job: video và tài liệu dùng hai trang khác nhau. */
export const jobHref = (id, kind) => (kind === 'video' ? `/app/video/${id}` : `/app/jobs/${id}`);

export const MODE_LABEL = {
  'two-column': 'Song ngữ 2 cột',
  bilingual: 'Song ngữ xen kẽ',
  clean: 'Chỉ bản dịch',
};

export const LEDGER_KIND = {
  signup_bonus: 'Tặng khi đăng ký',
  admin_adjust: 'Điều chỉnh bởi admin',
  topup: 'Nạp credit',
  charge: 'Phí dịch',
  cabin: 'Phí Dịch Cabin',
  refund: 'Hoàn tiền',
};

export const BRAND = 'Dịch AI';

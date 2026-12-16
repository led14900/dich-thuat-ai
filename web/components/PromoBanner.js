/**
 * Banner khuyến mại nạp credit: "chỉ mất 5%". % tính từ cài đặt (giá nạp ÷ giá USD thị trường),
 * nên admin đổi giá nạp thì banner tự đổi theo. Giá nạp không rẻ hơn thị trường thì không hiện.
 */
export function promoPercent(vndPerCredit, marketVnd) {
  if (!(vndPerCredit > 0) || !(marketVnd > 0) || vndPerCredit >= marketVnd) return null;
  return Math.round((vndPerCredit / marketVnd) * 1000) / 10;
}

const vnd = (n) => n.toLocaleString('vi-VN') + 'đ';

export default function PromoBanner({ vndPerCredit, marketVnd, example = 100, className = '' }) {
  const pct = promoPercent(vndPerCredit, marketVnd);
  if (pct === null) return null;
  return (
    <div className={`relative overflow-hidden rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4 ${className}`}>
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-400 text-sm font-bold text-white shadow-sm" aria-hidden="true">
          {pct}%
        </span>
        <div className="text-sm leading-relaxed text-amber-950">
          <p className="font-bold">Khuyến mại: nạp credit chỉ mất {pct.toLocaleString('vi-VN')}% thôi!</p>
          <p className="mt-0.5">
            Ví dụ: <b>${example} credit</b> chỉ <b className="text-orange-700">{vnd(example * vndPerCredit)}</b>
            {' '}<span className="text-amber-800/70 line-through">{vnd(example * marketVnd)}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

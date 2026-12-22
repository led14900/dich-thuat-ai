/**
 * Banner khuyến mại: "1 USD phí AI chỉ 1.500đ. Nạp 100 credit hết 150k. Tha hồ dịch hàng nghìn trang".
 * Không có giá gạch ngang: tỷ giá USD thị trường không phải giá bán cũ của dịch vụ.
 * Số tiền lấy từ cài đặt Giá nạp; số trang tính từ ước tính/trang của model rẻ nhất đang bật,
 * nên admin đổi giá hay đổi model thì banner tự đúng theo.
 * Chỉ hiện khi giá nạp rẻ hơn giá USD thị trường.
 */
const vnd = (n) => n.toLocaleString('vi-VN') + 'đ';
// "150k" cho số tròn nghìn dưới 1 triệu; từ 1 triệu trở lên viết đủ ("1.500.000đ", không phải "1.500k").
const short = (n) => (n % 1000 === 0 && n < 1_000_000 ? `${(n / 1000).toLocaleString('vi-VN')}k` : vnd(n));

export default function PromoBanner({ vndPerCredit, marketVnd, pageMicro, modelLabel, example = 100, className = '' }) {
  if (!(vndPerCredit > 0) || !(marketVnd > vndPerCredit)) return null;
  const pages = pageMicro > 0 ? Math.floor((example * 1e6) / pageMicro) : 0;
  // Làm tròn xuống cho khỏi hứa quá: 5.847 → 5.800
  const roundPages = pages >= 1000 ? Math.floor(pages / 100) * 100 : pages;
  return (
    <div className={`shine overflow-hidden rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4 ${className}`}>
      <div className="flex items-start gap-3">
        <span className="float-y grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-400 text-white shadow-sm" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" /></svg>
        </span>
        <div className="text-sm leading-relaxed text-amber-950">
          <p className="text-base font-bold">
            1 USD phí AI chỉ <span className="text-orange-700">{vnd(vndPerCredit)}</span>
          </p>
          <p>Nạp {example} credit hết {short(example * vndPerCredit)}. 1 credit = 1 USD phí AI.</p>
          {/* Chỉ nói "hàng nghìn" khi ước tính thật sự tới mức đó; không có ước tính thì không hứa số trang. */}
          {roundPages > 0 && (
            <p className="mt-0.5">
              {roundPages >= 1000 ? <>Tha hồ dịch {roundPages >= 10000 ? 'hàng chục nghìn' : 'hàng nghìn'} trang: khoảng </> : <>Dịch được khoảng </>}
              <b>{roundPages.toLocaleString('vi-VN')} trang</b>{modelLabel ? ` với ${modelLabel}` : ''}.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

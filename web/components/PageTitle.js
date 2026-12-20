/**
 * Tiêu đề trang thống nhất cho khu ứng dụng: ô biểu tượng dáng bong bóng (góc dưới trái nhỏ như logo) + H1 + mô tả.
 * Icon là component từ components/Icons.js. Phần phải (số dư, trạng thái) truyền qua aside.
 */
export default function PageTitle({ Icon, title, desc, aside = null, as: H = 'h1', className = '' }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <span className="bubble mt-0.5 grid h-10 w-10 shrink-0 place-items-center bg-ink text-white sm:h-11 sm:w-11" aria-hidden>
            <Icon width={20} height={20} />
          </span>
        )}
        <div className="min-w-0">
          <H className="text-xl font-bold leading-tight text-ink sm:text-2xl">{title}</H>
          {desc && <p className="mt-1 text-sm text-muted">{desc}</p>}
        </div>
      </div>
      {aside}
    </div>
  );
}

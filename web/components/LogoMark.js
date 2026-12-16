/** Biểu tượng thương hiệu — cùng hình với favicon (app/icon.svg). */
export default function LogoMark({ size = 32, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <rect width="64" height="64" rx="14" fill="#0b2545" />
      <rect x="11" y="10" width="27" height="33" rx="4" fill="#0e9f9a" />
      <rect x="24" y="20" width="29" height="35" rx="4" fill="#fff" />
      <rect x="29.5" y="28" width="18" height="3.4" rx="1.7" fill="#0b2545" />
      <rect x="29.5" y="35" width="18" height="3.4" rx="1.7" fill="#0b2545" />
      <rect x="29.5" y="42" width="11" height="3.4" rx="1.7" fill="#0e9f9a" />
    </svg>
  );
}

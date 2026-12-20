/**
 * Logo Dịch AI (hướng "D thoại"): chữ D có lòng là bong bóng thoại, chấm teal là dấu nặng của chữ "Dịch".
 * Sinh từ bộ file gốc ở public/brand/ (chữ đã chuyển thành nét vẽ từ Be Vietnam Pro ExtraBold, giấy phép OFL).
 * Không sửa tay toạ độ; đổi logo thì sinh lại cả bộ. Quy chuẩn dùng: docs/brand/HUONG-DAN-NHAN-DIEN.md.
 */
const TONES = {
  light: { ink: '#0b2545', dot: '#0e9f9a' },
  dark: { ink: '#ffffff', dot: '#2bbfb8' },
};

/** Biểu tượng riêng (không nền). Dùng khi chỗ hẹp hoặc tên thương hiệu đã có sẵn cạnh đó. */
export function BrandSymbol({ size = 32, tone = 'light', className = '' }) {
  const { ink, dot } = TONES[tone];
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <path fillRule="evenodd" fill={ink} d="M10 5.25H31A21 21 0 0 1 31 47.25H21L10 55.25ZM20 15.25H30A11 11 0 0 1 30 37.25H20Z"/><circle cx="45" cy="54.25" r="4.5" fill={dot}/>
    </svg>
  );
}

/** Logo ngang: biểu tượng + chữ "Dịch AI". height là chiều cao hộp logo, chiều rộng tự theo tỉ lệ. */
export function BrandLockup({ height = 30, tone = 'light', className = '' }) {
  const { ink, dot } = TONES[tone];
  return (
    <svg height={height} width={Math.round(height * 4.1559)} viewBox="0 0 483.75 116.4" aria-hidden="true" className={className}>
      <path fillRule="evenodd" fill={ink} d="M4 4H46.55A42.55 42.55 0 0 1 46.55 89.1H26.29L4 105.31ZM24.26 24.26H44.52A22.29 22.29 0 0 1 44.52 68.84H24.26Z"/><circle cx="74.92" cy="103.28" r="9.12" fill={dot}/><path fill={ink} d="M129.15 86.53V12.53H158.45Q167.55 12.53 174.45 15.68Q181.35 18.83 185.9 24.13Q190.45 29.43 192.75 36.03Q195.05 42.63 195.05 49.53Q195.05 56.43 192.75 63.03Q190.45 69.63 185.9 74.93Q181.35 80.23 174.45 83.38Q167.55 86.53 158.45 86.53ZM157.65 27.73H146.45V71.13H157.65Q164.55 71.13 169 67.93Q173.45 64.73 175.55 59.78Q177.65 54.83 177.65 49.33Q177.65 44.03 175.55 39.03Q173.45 34.03 169 30.88Q164.55 27.73 157.65 27.73Z M204.35 86.53V33.53H221.45V86.53Z M260.15 87.53Q252.95 87.53 247.7 85.18Q242.45 82.83 238.95 78.93Q235.45 75.03 233.75 70.13Q232.05 65.23 232.05 60.03Q232.05 54.83 233.75 49.93Q235.45 45.03 238.95 41.13Q242.45 37.23 247.7 34.88Q252.95 32.53 260.15 32.53Q267.45 32.53 272.2 34.63Q276.95 36.73 279.75 39.83Q282.55 42.93 283.85 46.03Q285.15 49.13 285.55 51.23Q285.95 53.33 285.95 53.33H270.05Q270.05 53.33 269.75 52.23Q269.45 51.13 268.5 49.63Q267.55 48.13 265.65 47.03Q263.75 45.93 260.65 45.93Q254.85 45.93 252 50.08Q249.15 54.23 249.15 60.03Q249.15 65.83 252 69.98Q254.85 74.13 260.65 74.13Q263.75 74.13 265.65 73.03Q267.55 71.93 268.5 70.43Q269.45 68.93 269.75 67.83Q270.05 66.73 270.05 66.73H285.95Q285.95 66.73 285.55 68.83Q285.15 70.93 283.85 74.03Q282.55 77.13 279.75 80.23Q276.95 83.33 272.2 85.43Q267.45 87.53 260.15 87.53Z M295.95 86.53V10.53H313.05V41.03H313.55Q314.55 39.43 316.3 37.43Q318.05 35.43 321 33.98Q323.95 32.53 328.35 32.53Q334.75 32.53 338.6 35.43Q342.45 38.33 344.15 42.78Q345.85 47.23 345.85 51.93V86.53H328.75V55.13Q328.75 51.73 326.95 49.08Q325.15 46.43 321.05 46.43Q316.55 46.43 314.8 49.38Q313.05 52.33 313.05 55.83V86.53Z M374.35 86.53 399.25 12.53H422.45L447.35 86.53H429.25L424.95 73.03H396.75L392.45 86.53ZM401.55 58.23H420.25L410.85 29.13Z M456.05 86.53V12.53H473.35V86.53Z"/><circle cx="212.9" cy="103.28" r="8.55" fill={dot}/>
    </svg>
  );
}

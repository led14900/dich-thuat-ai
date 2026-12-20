import { BrandSymbol } from './BrandLogo';

/** Biểu tượng thương hiệu (chữ D thoại). Giữ tên cũ để các trang đang dùng không phải đổi. */
export default function LogoMark({ size = 32, className = '', tone = 'light' }) {
  return <BrandSymbol size={size} tone={tone} className={className} />;
}

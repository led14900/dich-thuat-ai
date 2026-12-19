/**
 * Hình minh hoạ linh vật Dịch AI (WebP nền trong suốt trong public/img, hai cỡ -sm và -lg).
 * Kích thước thật của từng file để trình duyệt giữ chỗ đúng tỉ lệ, không nhảy bố cục khi ảnh tải xong.
 * motion: 'bob' bồng bềnh, 'wave' lắc chào; cả hai tắt khi người dùng bật giảm chuyển động (globals.css).
 */
const ART = {
  // name: [rộng -lg, cao -lg, rộng -sm]
  doc: [1099, 738, 640],
  cabin: [710, 742, 640],
  video: [1080, 704, 640],
  login: [965, 746, 640],
  app: [1385, 601, 640],
  notfound: [640, 878, 320],
  empty: [640, 820, 320],
  mascot: [480, 663, 240],
  upload: [870, 894, 640],
  scan: [858, 738, 640],
  bilingual: [1159, 714, 640],
  link: [916, 766, 640],
  voice: [1152, 740, 640],
  subtitle: [1145, 712, 640],
};

export default function Illustration({ name, alt = '', sizes = '100vw', priority = false, motion, delay = 0, className = '' }) {
  const [w, h, sm] = ART[name];
  const anim = motion === 'bob' ? 'anim-bob' : motion === 'wave' ? 'anim-wave' : '';
  return (
    <img
      src={`/img/${name}-lg.webp`}
      srcSet={`/img/${name}-sm.webp ${sm}w, /img/${name}-lg.webp ${w}w`}
      sizes={sizes}
      width={w}
      height={h}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      style={delay ? { animationDelay: `${delay}s` } : undefined}
      className={`${anim} select-none ${className}`}
    />
  );
}

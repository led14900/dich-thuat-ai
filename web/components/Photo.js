/**
 * Ảnh minh hoạ trong public/img (WebP, hai cỡ 640 và 1200 px), tải lười trừ khi priority.
 * Dùng <img> thường: ảnh đã nén sẵn, không cần bộ tối ưu ảnh của Next.
 */
export default function Photo({ name, alt, width = 1200, height = 800, sizes = '100vw', priority = false, className = '' }) {
  return (
    <img
      src={`/img/${name}-1200.webp`}
      srcSet={`/img/${name}-640.webp 640w, /img/${name}-1200.webp 1200w`}
      sizes={sizes}
      width={width}
      height={height}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? { fetchPriority: 'high' } : {})}
      className={className}
    />
  );
}

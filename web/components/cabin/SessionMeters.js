'use client';
/** Đồng hồ phiên và thanh mức âm thanh: tự vẽ lại theo giá trị đổi nhanh, không kéo cả trang vẽ lại. */
import { formatDuration } from './cabinApi';
import { useLiveValue } from './liveValue';

export function SessionTimer({ store }) {
  return formatDuration(useLiveValue(store));
}

export function LevelMeter({ store }) {
  const level = useLiveValue(store);
  return (
    <div className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-slate-200" role="img" aria-label="Mức âm thanh đầu vào">
      <div className="h-full rounded-full bg-accent-dark" style={{ width: `${Math.round(level * 100)}%` }} />
    </div>
  );
}

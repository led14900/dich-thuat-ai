import { useId } from 'react';

/**
 * Nền trang chủ: mạng nút "AI" nối với nhau, dữ liệu chạy dọc các cạnh.
 * SVG tĩnh + CSS, không cần JavaScript; nằm dưới nội dung và mờ dần ra rìa.
 */
const NODES = [
  [60, 80], [190, 40], [320, 120], [140, 210], [280, 260], [430, 60], [520, 190], [400, 330],
  [620, 90], [700, 250], [560, 360], [780, 140], [860, 300], [940, 70], [1010, 220], [900, 400],
  [1090, 120], [1150, 330], [1230, 60], [1300, 230], [1380, 120], [1340, 390], [80, 360], [220, 420],
];
const EDGES = [
  [0, 1], [1, 2], [0, 3], [3, 2], [3, 4], [2, 5], [5, 6], [4, 7], [6, 7], [5, 8], [8, 9], [6, 9], [9, 10], [7, 10],
  [8, 11], [11, 12], [9, 12], [11, 13], [13, 14], [12, 15], [14, 15], [14, 16], [16, 17], [15, 17], [16, 18],
  [18, 19], [17, 19], [19, 20], [19, 21], [3, 22], [22, 23], [4, 23],
];

export default function NetworkBg({ className = '' }) {
  // Trang chủ vẽ nền này 2 lần: mỗi bản một id gradient riêng (id trùng trong DOM là không hợp lệ).
  const glowId = `net-glow${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg viewBox="0 0 1440 460" preserveAspectRatio="xMidYMid slice" aria-hidden
      className={`net-bg pointer-events-none absolute inset-0 h-full w-full ${className}`}>
      <defs>
        <radialGradient id={glowId}><stop offset="0" stopColor="#0e9f9a" stopOpacity=".5" /><stop offset="1" stopColor="#0e9f9a" stopOpacity="0" /></radialGradient>
      </defs>
      <g stroke="#0b2545" strokeOpacity=".09" strokeWidth="1">
        {EDGES.map(([a, b], k) => <line key={k} x1={NODES[a][0]} y1={NODES[a][1]} x2={NODES[b][0]} y2={NODES[b][1]} />)}
      </g>
      {/* "Gói tin" chạy dọc một số cạnh */}
      <g stroke="#0e9f9a" strokeWidth="2" strokeLinecap="round" fill="none">
        {EDGES.filter((_, k) => k % 3 === 0).map(([a, b], k) => (
          <line key={k} className="net-flow" style={{ animationDelay: `${(k * 0.73) % 5}s`, animationDuration: `${3 + (k % 4)}s` }}
            x1={NODES[a][0]} y1={NODES[a][1]} x2={NODES[b][0]} y2={NODES[b][1]} pathLength="100" />
        ))}
      </g>
      {NODES.map(([x, y], k) => (
        <g key={k}>
          {k % 4 === 0 && <circle className="net-pulse" style={{ animationDelay: `${(k * 0.4) % 4}s` }} cx={x} cy={y} r="18" fill={`url(#${glowId})`} />}
          <circle cx={x} cy={y} r={k % 4 === 0 ? 3.5 : 2.5} fill={k % 4 === 0 ? '#0e9f9a' : '#0b2545'} fillOpacity={k % 4 === 0 ? 0.7 : 0.18} />
        </g>
      ))}
    </svg>
  );
}

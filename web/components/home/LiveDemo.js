'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * Khung minh hoạ ở trang chủ: quét bản gốc rồi "AI" trả bản dịch từng chữ, lần lượt qua vài ngôn ngữ.
 * Chỉ là hoạt cảnh, không gọi máy chủ. Người dùng bật "giảm chuyển động" thì hiện luôn bản dịch đầy đủ.
 */
const VI = { to: 'Tiếng Việt', toFlag: 'VI' };
const SAMPLES = [
  { ...VI,
    file: 'huong-dan-su-dung.pdf', lang: 'English', flag: 'EN',
    src: ['3. Getting started', 'Charge the device for 2 hours before first use. The light turns green when fully charged.'],
    rows: [['Mode', 'Battery'], ['Eco', '8 hours']],
    dst: ['3. Bắt đầu sử dụng', 'Sạc thiết bị 2 giờ trước lần dùng đầu tiên. Đèn chuyển sang màu xanh khi sạc đầy.'],
    drows: [['Chế độ', 'Pin'], ['Tiết kiệm', '8 giờ']],
  },
  { ...VI,
    file: 'hop-dong-mua-ban.docx', lang: '中文', flag: 'ZH',
    src: ['第五条 付款方式', '买方应在收到货物后三十日内支付全部货款。逾期付款的，按日支付万分之五的违约金。'],
    rows: [['期限', '金额'], ['30 天', '100%']],
    dst: ['Điều 5. Phương thức thanh toán', 'Bên mua thanh toán toàn bộ tiền hàng trong 30 ngày kể từ khi nhận hàng. Chậm trả thì chịu phạt 0,05% mỗi ngày.'],
    drows: [['Thời hạn', 'Số tiền'], ['30 ngày', '100%']],
  },
  { ...VI,
    file: 'bai-giang-vat-ly.jpg', lang: '日本語', flag: 'JA',
    src: ['運動エネルギー', '質量 m の物体が速さ v で動くとき、運動エネルギーは次の式で表される。'],
    math: 'E = ½ m v²',
    dst: ['Động năng', 'Khi vật có khối lượng m chuyển động với tốc độ v, động năng của nó được tính theo công thức sau.'],
  },
  {
    file: 'bao-cao-tai-chinh.pdf', lang: 'Tiếng Việt', flag: 'VI', to: 'English', toFlag: 'EN',
    src: ['Kết quả kinh doanh quý III', 'Doanh thu thuần đạt 1.250 tỷ đồng, tăng 18% so với cùng kỳ nhờ mảng xuất khẩu.'],
    rows: [['Chỉ tiêu', 'Quý III'], ['Lợi nhuận', '215 tỷ đồng']],
    dst: ['Q3 business results', 'Net revenue reached VND 1,250 billion, up 18% year on year, driven by exports.'],
    drows: [['Item', 'Q3'], ['Profit', 'VND 215 bn']],
  },
  {
    file: 'product-manual.docx', lang: 'English', flag: 'EN', to: '日本語', toFlag: 'JA',
    src: ['Safety notice', 'Do not expose the battery to temperatures above 60°C or leave it in direct sunlight.'],
    rows: [['Item', 'Limit'], ['Temperature', '60°C']],
    // "above 60°C" là trên 60°C (không gồm 60°C): dùng を超える, không dùng 以上 (từ 60°C trở lên).
    dst: ['安全上の注意', 'バッテリーを60°Cを超える環境に置いたり、直射日光の当たる場所に放置したりしないでください。'],
    drows: [['項目', '上限'], ['温度', '60°C']],
  },
  {
    file: 'hoi-nghi.png', lang: '한국어', flag: 'KO', to: 'English', toFlag: 'EN',
    src: ['회의록', '다음 회의는 3월 15일 오전 10시에 본사 대회의실에서 열립니다. 참석자는 자료를 미리 검토해 주십시오.'],
    dst: ['Meeting minutes', 'The next meeting will be held on March 15 at 10 a.m. in the main conference room at head office. Please review the materials beforehand.'],
  },
  {
    file: 'fiche-technique.pdf', lang: 'Français', flag: 'FR', to: '简体中文', toFlag: 'ZH',
    src: ['Caractéristiques', "L'appareil fonctionne sous 220 V et consomme moins de 15 W en mode veille."],
    rows: [['Tension', 'Veille'], ['220 V', '< 15 W']],
    dst: ['技术参数', '本设备使用 220 V 电压，待机功耗低于 15 W。'],
    drows: [['电压', '待机'], ['220 V', '< 15 W']],
  },
];

const PER_CHAR = 22;   // ms mỗi ký tự (tốc độ chữ hiện ra)
// Mỗi lần vẽ lại thêm vài ký tự (~15 lần/giây) thay vì 45 lần/giây: tốc độ chữ như cũ nhưng React vẽ lại ít hơn 3 lần,
// đỡ tốn CPU/pin trên điện thoại.
const TICK = 66;
const HOLD = 2600;     // dừng lại sau khi dịch xong một trang

/**
 * onDone: gọi khi dịch xong một mẫu (khung luân phiên chuyển sang công cụ khác); không có thì tự sang mẫu sau.
 * start: mẫu bắt đầu (mỗi lần quay lại khung tài liệu hiện mẫu khác).
 */
export default function LiveDemo({ onDone, start = 0, frameless = false }) {
  const [order, setOrder] = useState(() => SAMPLES.map((_, k) => k)); // máy chủ và lần vẽ đầu giữ thứ tự cố định
  const [step, setStep] = useState(start % SAMPLES.length);
  const i = order[step];
  const [n, setN] = useState(0);          // số ký tự bản dịch đã "trả về"
  const [reduce, setReduce] = useState(false);
  const [paused, setPaused] = useState(false); // khuất khỏi màn hình hoặc tab ẩn: dừng hẹn giờ cho đỡ tốn pin
  const box = useRef(null);
  const timer = useRef();
  const s = SAMPLES[i];
  const full = s.dst.join('\n');

  // Sau khi mở trang mới xáo ngẫu nhiên thứ tự (tránh lệch giữa HTML máy chủ và trình duyệt).
  // Giữ nguyên mẫu đầu đang hiện, chỉ xáo các mẫu sau: không chớp đổi mẫu ngay khi vừa mở trang.
  useEffect(() => {
    const o = SAMPLES.map((_, k) => k);
    for (let k = o.length - 1; k > 1; k--) { const j = 1 + Math.floor(Math.random() * k); [o[k], o[j]] = [o[j], o[k]]; }
    setOrder(o);
  }, []);

  useEffect(() => {
    let visible = true, hidden = document.hidden;
    const update = () => setPaused(!visible || hidden);
    const io = 'IntersectionObserver' in window
      ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); })
      : null;
    if (io && box.current) io.observe(box.current);
    const onVis = () => { hidden = document.hidden; update(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduce(mq.matches);
    const on = e => setReduce(e.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  useEffect(() => {
    if (reduce) { setN(full.length); return; }
    clearTimeout(timer.current);
    if (paused) return;
    if (n < full.length) timer.current = setTimeout(() => setN(n + Math.round(TICK / PER_CHAR) + (Math.random() < 0.3 ? 1 : 0)), n === 0 ? 900 : TICK);
    else timer.current = setTimeout(() => { if (onDone) { onDone(); return; } setN(0); setStep((step + 1) % SAMPLES.length); }, HOLD);
    return () => clearTimeout(timer.current);
  }, [n, step, reduce, paused, full.length, onDone]);

  const shown = full.slice(0, n);
  const [title, ...rest] = shown.split('\n');
  const body = rest.join('\n');
  const done = n >= full.length;
  const pct = Math.min(100, Math.round((n / full.length) * 100));
  const tokens = Math.round(1200 + n * 9.3);
  // Nhãn theo loại file mẫu: ảnh là 1 trang, Word chia theo phần, PDF theo trang.
  const where = /\.(jpe?g|png|webp)$/i.test(s.file) ? 'Ảnh 1/1' : /\.docx$/i.test(s.file) ? `Phần ${(i % 3) + 2}/6` : `Trang ${(i % 4) + 3}/12`;

  return (
    <div ref={box} className={frameless ? 'relative' : 'card relative overflow-hidden shadow-xl shadow-ink/5'} role="figure" aria-label="Minh hoạ dịch tài liệu">
      <div className="flex items-center gap-1.5 border-b border-line bg-paper px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/70" /><span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/70" /><span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/70" />
        <span key={s.file} className="fade-up ml-2 truncate text-xs text-muted">{s.file} → {s.to} · Song ngữ 2 cột</span>
        <span className={`ml-auto flex shrink-0 items-center gap-1.5 text-[11px] font-semibold ${done ? 'text-accent-dark' : 'text-ink'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${done ? 'bg-accent' : 'bg-accent live-dot'}`} />{done ? 'Đã dịch' : 'AI đang dịch'}
        </span>
      </div>

      {/* Giữ 2 cột cả trên điện thoại (đây là minh hoạ song ngữ 2 cột), nhưng chữ và lề gọn hơn cho đủ chỗ. */}
      <div className="grid flex-1 grid-cols-2 divide-x divide-line text-[13px] sm:text-sm [&>*]:min-w-0">
        {/* Bản gốc + tia quét */}
        <div key={'s' + i} className="fade-up relative min-h-[15rem] space-y-2 overflow-hidden p-3 [overflow-wrap:anywhere] sm:p-5">
          <span className="badge bg-ink/5 text-ink">{s.flag} · {s.lang}</span>
          <p className="font-semibold">{s.src[0]}</p>
          <p className="text-muted">{s.src[1]}</p>
          {s.rows && <MiniTable rows={s.rows} />}
          {s.math && <p className="rounded-md bg-paper py-2 text-center font-serif text-base italic">{s.math}</p>}
          {!done && !reduce && <span className="scan-beam pointer-events-none absolute inset-x-0 top-0 h-16" aria-hidden />}
        </div>

        {/* Bản dịch trả về từng chữ */}
        <div className="relative min-h-[15rem] space-y-2 bg-accent/5 p-3 [overflow-wrap:anywhere] sm:p-5">
          <span key={'t' + i} className="pop-in badge bg-accent/15 text-accent-deep">{s.toFlag} · {s.to}</span>
          <p className="font-semibold">{title}{n > 0 && !body && !done && <Caret />}</p>
          {body && <p className="text-ink/80">{body}{!done && <Caret />}</p>}
          {/* Bảng/công thức luôn chiếm chỗ (ẩn tới khi dịch xong): khung không nhảy cao thấp mỗi vòng. */}
          {s.drows && <div className={done ? '' : 'invisible'} aria-hidden={!done || undefined}><MiniTable rows={s.drows} /></div>}
          {s.math && <p className={`rounded-md bg-white py-2 text-center font-serif text-base italic ${done ? '' : 'invisible'}`} aria-hidden={!done || undefined}>{s.math}</p>}
          {n === 0 && !reduce && (
            <div className="space-y-2 pt-1" aria-hidden>
              <div className="skeleton h-3 w-2/3" /><div className="skeleton h-3 w-full" /><div className="skeleton h-3 w-5/6" />
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
        <div className="mb-2 h-1 overflow-hidden rounded-full bg-line">
          <div className={`h-full rounded-full bg-accent transition-[width] duration-150 ${done ? '' : 'progress-active'}`} style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center justify-between">
          <span>{where} · <span className="tabular-nums">{tokens.toLocaleString('vi-VN')}</span> token</span>
          <span className="font-semibold tabular-nums text-accent-dark">−{(tokens * 0.00000064).toFixed(4).replace('.', ',')} credit</span>
        </div>
      </div>
    </div>
  );
}

function MiniTable({ rows }) {
  return (
    <table className="w-full border border-line text-xs">
      <tbody>{rows.map((r, k) => (
        <tr key={k} className={k === 0 ? 'bg-paper' : ''}>{r.map((c, j) => <td key={j} className="border border-line p-1">{c}</td>)}</tr>
      ))}</tbody>
    </table>
  );
}

function Caret() {
  return <span className="ml-0.5 inline-block h-[1.05em] w-[0.45em] translate-y-[2px] rounded-[1px] bg-accent caret-blink" aria-hidden />;
}

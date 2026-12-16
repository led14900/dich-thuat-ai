// Chụp banner.html ra PNG 4K (cạnh ngang 3840px) ba tỉ lệ: node marketing/facebook/render.js
// Cần Playwright + Chromium (không nằm trong dependency của web/), cài một lần ở thư mục gốc repo:
//   npm i --no-save playwright && npx playwright install chromium
// Cần mạng để tải font Be Vietnam Pro từ Google Fonts; thiếu font / ảnh hay bố cục tràn thì dừng với mã lỗi, không xuất ảnh sai.
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');

const SIZES = [['square', 1080, 1080], ['portrait', 1080, 1350], ['landscape', 1200, 628]];
const WEIGHTS = [400, 500, 600, 700, 800];

(async () => {
  const b = await chromium.launch();
  try {
    for (const [size, w, h] of SIZES) {
      const scale = 3840 / w; // bố cục giữ nguyên, chỉ tăng mật độ điểm ảnh
      const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
      try {
        // pathToFileURL: đường dẫn Windows (C:\...), dấu cách, chữ có dấu hay "#" trong tên thư mục vẫn ra URL đúng.
        const url = pathToFileURL(path.join(__dirname, 'banner.html'));
        url.searchParams.set('size', size);
        await p.goto(url.href, { waitUntil: 'networkidle' });
        await p.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
        });

        // Kiểm tra TRƯỚC khi ghi ảnh.
        const problems = await p.evaluate((weights) => {
          const out = [];
          for (const wt of weights) {
            if (!document.fonts.check(`${wt} 30px "Be Vietnam Pro"`)) out.push(`thiếu font Be Vietnam Pro ${wt}`);
          }
          for (const img of document.images) if (!img.complete || !img.naturalWidth) out.push(`không tải được ảnh ${img.getAttribute('src')}`);
          const ad = document.getElementById('ad').getBoundingClientRect();
          // Chỉ xét vùng nội dung (bỏ .glow / .net trang trí cố ý tràn ra ngoài).
          for (const el of document.querySelectorAll('#ad .text, #ad .doc, #ad .cta')) {
            const r = el.getBoundingClientRect();
            if (r.left < ad.left - 1 || r.right > ad.right + 1 || r.top < ad.top - 1 || r.bottom > ad.bottom + 1) {
              out.push(`${el.className} tràn ra ngoài banner`);
            }
          }
          for (const el of document.querySelectorAll('#ad .doc, #ad .bar')) {
            if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.className} bị tràn ngang bên trong`);
          }
          // Vuông / dọc: khung tài liệu không được đè lên thanh CTA đặt tuyệt đối ở đáy.
          const doc = document.querySelector('#ad .doc');
          const cta = document.querySelector('#ad .cta');
          if (doc && cta && doc.getBoundingClientRect().bottom + 16 > cta.getBoundingClientRect().top) out.push('khung tài liệu đè lên thanh CTA');
          return out;
        }, WEIGHTS);
        if (problems.length) throw new Error(`${size}: ${problems.join('; ')}`);

        const file = path.join(__dirname, `banner-${size}-${Math.round(w * scale)}x${Math.round(h * scale)}.png`);
        await p.locator('#ad').screenshot({ path: file });
        console.log('đã xuất', path.basename(file));
      } finally {
        await p.close();
      }
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error('Không xuất được banner:', e.message);
  process.exitCode = 1;
});

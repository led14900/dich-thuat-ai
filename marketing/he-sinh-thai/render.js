// Chụp banner.html ra PNG ba tỉ lệ ở mật độ 2x: node marketing/he-sinh-thai/render.js
// Cần Playwright + Chromium (xem marketing/facebook/render.js) và mạng để tải font Be Vietnam Pro.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }
const path = require('path');
const { pathToFileURL } = require('url');

const SIZES = [['square', 1080, 1080], ['portrait', 1080, 1350], ['landscape', 1200, 628]];
const SCALE = 2;

(async () => {
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    for (const [size, w, h] of SIZES) {
      const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: SCALE });
      const url = pathToFileURL(path.join(__dirname, 'banner.html'));
      url.searchParams.set('size', size);
      await p.goto(url.href, { waitUntil: 'networkidle' });
      await p.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
      await p.waitForTimeout(200);
      const problems = await p.evaluate(() => {
        const out = [];
        if (!document.fonts.check('800 30px "Be Vietnam Pro"')) out.push('thiếu font Be Vietnam Pro');
        for (const img of document.images) if (!img.naturalWidth) out.push(`không tải được ảnh ${img.getAttribute('src')}`);
        const ad = document.getElementById('ad').getBoundingClientRect();
        for (const el of document.querySelectorAll('#ad .head, #ad .foot, #ad .card, #ad .hub .core')) {
          const r = el.getBoundingClientRect();
          if (r.left < ad.left - 1 || r.right > ad.right + 1 || r.top < ad.top - 1 || r.bottom > ad.bottom + 1) out.push(`${el.className} tràn ra ngoài banner`);
        }
        for (const el of document.querySelectorAll('#ad .card')) {
          if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) out.push(`thẻ "${el.querySelector('.name').textContent}" bị tràn chữ`);
        }
        return out;
      });
      if (problems.length) throw new Error(`${size}: ${problems.join('; ')}`);
      const file = path.join(__dirname, `banner-${size}-${w * SCALE}x${h * SCALE}.png`);
      await p.locator('#ad').screenshot({ path: file });
      console.log('đã xuất', path.basename(file));
      await p.close();
    }
  } finally { await b.close(); }
})().catch((e) => { console.error('Không xuất được banner:', e.message); process.exitCode = 1; });

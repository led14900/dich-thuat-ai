// Chụp banner-ai.html ra PNG ba tỉ lệ ở mật độ 2x: node marketing/facebook/render-ai.js
// Cần Playwright + Chromium (xem render.js) và mạng để tải font Be Vietnam Pro.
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
      const url = pathToFileURL(path.join(__dirname, 'banner-ai.html'));
      url.searchParams.set('size', size);
      await p.goto(url.href, { waitUntil: 'networkidle' });
      await p.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
      await p.waitForTimeout(200);
      const problems = await p.evaluate(() => {
        const out = [];
        if (!document.fonts.check('800 30px "Be Vietnam Pro"')) out.push('thiếu font Be Vietnam Pro');
        for (const img of document.images) if (!img.naturalWidth) out.push(`không tải được ảnh ${img.getAttribute('src')}`);
        const ad = document.getElementById('ad').getBoundingClientRect();
        const els = [...document.querySelectorAll('#ad h1, #ad .sub, #ad .foot, #ad .top, #ad .bub, #ad .chip')];
        for (const el of els) {
          const r = el.getBoundingClientRect();
          if (r.left < ad.left - 1 || r.right > ad.right + 1 || r.top < ad.top - 1 || r.bottom > ad.bottom + 1) out.push(`${el.className || el.tagName} tràn ra ngoài banner`);
        }
        // Bong bóng không được đè lên chữ, chân banner hay lõi AI
        const solid = [...document.querySelectorAll('#ad h1, #ad .sub, #ad .foot, #ad .top, #ad .chip')].map(e => e.getBoundingClientRect());
        for (const b of document.querySelectorAll('#ad .bub')) {
          const r = b.getBoundingClientRect();
          if (solid.some(s => r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top)) out.push(`bong bóng "${b.textContent}" đè lên nội dung`);
        }
        return out;
      });
      if (problems.length) throw new Error(`${size}: ${problems.join('; ')}`);
      const file = path.join(__dirname, `banner-ai-${size}-${w * SCALE}x${h * SCALE}.png`);
      await p.locator('#ad').screenshot({ path: file });
      console.log('đã xuất', path.basename(file));
      await p.close();
    }
  } finally { await b.close(); }
})().catch((e) => { console.error('Không xuất được banner:', e.message); process.exitCode = 1; });

// Chụp ket-qua.html ra 3 ảnh vuông 2160×2160: node marketing/facebook/render-ket-qua.js
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }
const path = require('path');
const { pathToFileURL } = require('url');
(async () => {
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    for (const n of ['a', 'b', 'c']) {
      const p = await b.newPage({ viewport: { width: 1080, height: 1080 }, deviceScaleFactor: 2 });
      const url = pathToFileURL(path.join(__dirname, 'ket-qua.html')); url.searchParams.set('n', n);
      await p.goto(url.href, { waitUntil: 'networkidle' });
      await p.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
      const bad = await p.evaluate(() => {
        const out = [];
        if (!document.fonts.check('800 30px "Be Vietnam Pro"')) out.push('thiếu font');
        for (const i of document.images) if (!i.naturalWidth) out.push('thiếu ảnh ' + i.getAttribute('src'));
        const ad = document.getElementById('ad').getBoundingClientRect();
        for (const el of document.querySelectorAll('#ad h1, #ad .foot, #ad .checks, #ad .step')) {
          const r = el.getBoundingClientRect();
          if (r.right > ad.right + 1 || r.bottom > ad.bottom + 1 || r.left < ad.left - 1) out.push(el.className + ' tràn');
        }
        // Danh sách tích và nút "AI dịch" không được đè lên trang Word hay bản PDF gốc
        const word = document.querySelector('.word').getBoundingClientRect(), src = document.querySelector('.src').getBoundingClientRect();
        for (const el of document.querySelectorAll('.checks')) {
          const r = el.getBoundingClientRect();
          for (const c of [word, src]) if (r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top) out.push(el.className + ' đè lên ảnh tài liệu');
        }
        return out;
      });
      if (bad.length) throw new Error(`${n}: ${bad.join('; ')}`);
      await p.locator('#ad').screenshot({ path: path.join(__dirname, `ket-qua-${n}-2160x2160.png`) });
      console.log('đã xuất', `ket-qua-${n}-2160x2160.png`);
      await p.close();
    }
  } finally { await b.close(); }
})().catch(e => { console.error('Không xuất được ảnh:', e.message); process.exitCode = 1; });

// Chụp banner.html ra PNG ba kích thước: node marketing/facebook/render.js
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch();
  for (const [size, w, h] of [['square', 1080, 1080], ['portrait', 1080, 1350], ['landscape', 1200, 628]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.goto('file://' + path.join(__dirname, 'banner.html') + '?size=' + size);
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(800);
    await p.locator('#ad').screenshot({ path: path.join(__dirname, `banner-${size}-${w}x${h}.png`) });
    const over = await p.evaluate(() => { const a = document.getElementById('ad'); return [a.scrollWidth > a.clientWidth, a.scrollHeight > a.clientHeight, [...a.querySelectorAll('.doc,.offer,.cta,.text')].map(e => Math.round(e.getBoundingClientRect().bottom))]; });
    console.log(size, over, await p.evaluate(() => document.fonts.check('700 30px "Be Vietnam Pro"')));
  }
  await b.close();
})();

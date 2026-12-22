// Chụp banner.html ra PNG ba tỉ lệ ở mật độ điểm ảnh 2x: node marketing/facebook/render.js
// Cần Playwright + Chromium (không nằm trong dependency của web/), cài một lần ở thư mục gốc repo:
//   npm i --no-save playwright && npx playwright install chromium
// (Có sẵn Chrome: đặt CHROME_PATH=đường-dẫn-chrome, chỉ cần gói playwright-core.)
// Cần mạng để tải font Be Vietnam Pro từ Google Fonts; thiếu font / ảnh hay bố cục tràn thì dừng với mã lỗi, không xuất ảnh sai.
// Trước khi chụp: đối chiếu campaign.js với bài đăng và với cài đặt mặc định của web (giá, quà, số ngôn ngữ).
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const CAMPAIGN = require('./campaign');

const SIZES = [['square', 1080, 1080], ['portrait', 1080, 1350], ['landscape', 1200, 628]];
const WEIGHTS = [400, 500, 600, 700, 800];
// Hệ số nguyên: 3840/1080 = 3,555... làm viền mảnh 1px nhoè vì làm tròn điểm ảnh lẻ, và PNG 4K nặng 7–8 MB
// trong khi Facebook thu ảnh bảng tin về tối đa ~2048px rồi nén lại. 2x: 2160×2160, 2160×2700, 2400×1256.
const SCALE = 2;

/** Số liệu trong campaign.js phải khớp bài đăng và cài đặt mặc định của web; lệch thì không xuất ảnh. */
function checkCampaign() {
  const out = [];
  const c = CAMPAIGN;
  const vnd = (n) => n.toLocaleString('vi-VN');
  const post = fs.readFileSync(path.join(__dirname, 'noi-dung-bai-dang.md'), 'utf8');
  const price = c.packCredits * c.vndPerCredit;
  for (const m of post.matchAll(/(\d+) credit dịch thử|tặng (\d+) credit|nhận (\d+) credit/gi)) {
    const n = Number(m[1] || m[2] || m[3]);
    if (n !== c.signupBonus) out.push(`bài đăng ghi "${m[0]}", campaign.js: ${c.signupBonus} credit`);
  }
  for (const m of post.matchAll(/nạp (\d+) credit chỉ ([\d.]+)(k|đ)/gi)) {
    const got = m[3].toLowerCase() === 'k' ? Number(m[2]) * 1000 : Number(m[2].replace(/\./g, ''));
    if (Number(m[1]) !== c.packCredits || got !== price) out.push(`bài đăng ghi "${m[0]}", campaign.js: ${c.packCredits} credit = ${vnd(price)}đ`);
  }
  for (const m of post.matchAll(/(\d+) ngôn ngữ/g)) {
    if (Number(m[1]) !== c.languages) out.push(`bài đăng ghi "${m[0]}", campaign.js: ${c.languages}`);
  }
  // Cài đặt mặc định của web (database mới). Trang quản trị có thể đặt khác: khi đổi giá thật thì sửa cả campaign.js.
  try {
    const { DEFAULT_SETTINGS, MICRO } = require('../../web/server/db');
    const { LANGUAGES } = require('../../web/server/ingest');
    if (Number(DEFAULT_SETTINGS.vnd_per_credit) !== c.vndPerCredit) out.push(`web mặc định ${DEFAULT_SETTINGS.vnd_per_credit}đ/credit, campaign.js ${c.vndPerCredit}`);
    if (Number(DEFAULT_SETTINGS.signup_bonus_micro) / MICRO !== c.signupBonus) out.push(`web mặc định tặng ${Number(DEFAULT_SETTINGS.signup_bonus_micro) / MICRO} credit, campaign.js ${c.signupBonus}`);
    if (LANGUAGES.length !== c.languages) out.push(`web có ${LANGUAGES.length} ngôn ngữ, campaign.js ${c.languages}`);
  } catch (e) {
    console.warn('Bỏ qua đối chiếu với web (không nạp được web/server):', e.message);
  }
  if (out.length) throw new Error(`Số liệu chiến dịch lệch: ${out.join('; ')}`);
}

(async () => {
  checkCampaign();
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    for (const [size, w, h] of SIZES) {
      const scale = SCALE; // bố cục giữ nguyên, chỉ tăng mật độ điểm ảnh
      const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
      try {
        // pathToFileURL: đường dẫn Windows (C:\...), dấu cách, chữ có dấu hay "#" trong tên thư mục vẫn ra URL đúng.
        const url = pathToFileURL(path.join(__dirname, 'banner.html'));
        url.searchParams.set('size', size);
        await p.goto(url.href, { waitUntil: 'networkidle' });
        // Nạp đủ mọi độ đậm: khổ ngang không dùng hết nên trình duyệt không tự tải.
        await p.evaluate(async (weights) => {
          await Promise.all(weights.map(w => document.fonts.load(`${w} 30px "Be Vietnam Pro"`)));
          await document.fonts.ready;
          await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
        }, WEIGHTS);

        // Kiểm tra TRƯỚC khi ghi ảnh.
        const problems = await p.evaluate((weights) => {
          const out = [];
          for (const wt of weights) {
            if (!document.fonts.check(`${wt} 30px "Be Vietnam Pro"`)) out.push(`thiếu font Be Vietnam Pro ${wt}`);
          }
          for (const img of document.images) if (!img.complete || !img.naturalWidth) out.push(`không tải được ảnh ${img.getAttribute('src')}`);
          const ad = document.getElementById('ad').getBoundingClientRect();
          // Chỉ xét vùng nội dung (bỏ .glow / .net trang trí cố ý tràn ra ngoài).
          for (const el of document.querySelectorAll('#ad .text, #ad .doc, #ad .cta, #ad .text > *')) {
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

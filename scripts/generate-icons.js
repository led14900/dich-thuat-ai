/**
 * generate-icons.js — sinh icon của app desktop từ MỘT ảnh nguồn vuông.
 *
 * Chạy bằng Electron (đã có trong devDependencies) để dùng nativeImage thu nhỏ
 * ảnh, không cần gói native ngoài package.json như @napi-rs/canvas trước đây:
 *   npm run icons -- <đường-dẫn-ảnh-nguồn.png>
 *   (= electron scripts/generate-icons.js <ảnh-nguồn.png>)
 * Không truyền ảnh nguồn thì dùng build/icon.png đang có.
 *
 * Đầu ra (mỗi file một vai trò, không còn bản trùng):
 *   build/icon.png            512×512 — ảnh gốc lưu trong repo, dùng để sinh lại
 *   build/icon.ico            16/32/48/256 — electron-builder và scripts/afterPack.js
 *   renderer/assets/icon.png  256×256 — icon cửa sổ (main.js) và thông báo
 * Trước đây script ghi nguyên ảnh 1024×1024 (1,2 MB) vào hai chỗ và .ico vào
 * hai chỗ, trong khi renderer chỉ cần một PNG nhỏ và không dùng .ico.
 */
const fs = require('fs');
const path = require('path');
const { app, nativeImage } = require('electron');
const pngToIcoRaw = require('png-to-ico');
const pngToIco = pngToIcoRaw.default || pngToIcoRaw;

const root = path.join(__dirname, '..');
// Tham số dòng lệnh đầu tiên không phải cờ của Electron và không phải chính script này.
const args = process.argv.slice(1).filter(a => !a.startsWith('--') && path.resolve(a) !== __filename);
const sourcePng = args[0] ? path.resolve(args[0]) : path.join(root, 'build', 'icon.png');

const OUTPUTS = [
  { file: path.join(root, 'build', 'icon.png'), size: 512 },
  { file: path.join(root, 'renderer', 'assets', 'icon.png'), size: 256 },
];
const ICO_FILE = path.join(root, 'build', 'icon.ico');
const ICO_SIZES = [16, 32, 48, 256];

function resized(img, size) {
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG();
}

async function main() {
  console.log(`Đang đọc ảnh nguồn: ${sourcePng}`);
  const img = nativeImage.createFromPath(sourcePng);
  if (img.isEmpty()) throw new Error('Không đọc được ảnh nguồn (cần file PNG).');
  const { width, height } = img.getSize();
  if (width !== height) throw new Error(`Ảnh nguồn phải vuông, đang là ${width}×${height}.`);
  if (width < 256) throw new Error(`Ảnh nguồn quá nhỏ (${width}px) — cần tối thiểu 256px.`);

  // Đọc xong ảnh nguồn rồi mới ghi: nguồn có thể chính là build/icon.png.
  const pngs = OUTPUTS.map(o => ({ ...o, data: resized(img, o.size) }));
  const icoParts = ICO_SIZES.map(size => resized(img, size));

  for (const { file, size, data } of pngs) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    console.log(`Đã tạo ${path.relative(root, file)} (${size}px, ${Math.round(data.length / 1024)} KB)`);
  }

  const ico = await pngToIco(icoParts);
  fs.writeFileSync(ICO_FILE, ico);
  console.log(`Đã tạo ${path.relative(root, ICO_FILE)} (${ICO_SIZES.join('/')}px, ${Math.round(ico.length / 1024)} KB)`);
}

app.whenReady()
  .then(main)
  .then(() => app.quit())
  .catch((err) => {
    console.error('Lỗi khi sinh icon:', err.message || err);
    app.exit(1);
  });

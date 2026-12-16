/**
 * afterPack.js — electron-builder afterPack hook
 *
 * Runs rcedit with FULL version strings + icon.
 * package.json hiện để signAndEditExecutable: true, nên bước rcedit có sẵn của
 * electron-builder vẫn chạy. Hook này là lớp dự phòng: ghi lại icon + chuỗi
 * phiên bản, có chờ và thử lại vì Windows Defender hay khoá file .exe vừa tạo.
 * Mọi lỗi ở đây chỉ cảnh báo, không làm hỏng bản build.
 */
const path = require('path');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  // Find rcedit — cache có thể bị đổi chỗ bằng ELECTRON_BUILDER_CACHE hoặc
  // LOCALAPPDATA không nằm dưới home (máy công ty, CI).
  const cacheRoots = [
    process.env.ELECTRON_BUILDER_CACHE,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache'),
    path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache'),
  ].filter(Boolean);
  let rceditPath = null;

  for (const root of cacheRoots) {
    const cacheDir = path.join(root, 'winCodeSign');
    if (rceditPath || !fs.existsSync(cacheDir)) continue;
    for (const entry of fs.readdirSync(cacheDir)) {
      const candidate = path.join(cacheDir, entry, 'rcedit-x64.exe');
      if (fs.existsSync(candidate)) {
        rceditPath = candidate;
        break;
      }
    }
  }

  if (!rceditPath) {
    console.warn('[afterPack] rcedit not found, skipping resource edit');
    return;
  }

  const appInfo = context.packager.appInfo;
  const productName = appInfo.productFilename || appInfo.productName || 'AI Translate';
  const exePath = path.join(context.appOutDir, `${productName}.exe`);
  const iconPath = path.join(context.packager.projectDir, 'build', 'icon.ico');

  if (!fs.existsSync(exePath)) {
    console.warn(`[afterPack] EXE not found: ${exePath}`);
    return;
  }

  // Build rcedit args: icon + all version strings
  const args = [exePath];

  // Icon
  if (fs.existsSync(iconPath)) {
    args.push('--set-icon', iconPath);
  }

  // Version strings (ASCII only to prevent rcedit crash)
  // Bỏ dấu tiếng Việt trước khi lọc ASCII: lọc thẳng thì "Dịch thuật" thành
  // "Dch thut". © đổi thành (c).
  const sanitize = (s) => String(s || '')
    .replace(/©/g, '(c)')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, '');

  args.push('--set-version-string', 'FileDescription', sanitize(appInfo.description || appInfo.productName));
  args.push('--set-version-string', 'ProductName', sanitize(appInfo.productName));
  args.push('--set-version-string', 'LegalCopyright', sanitize(appInfo.copyright || `Copyright 2026 ${appInfo.companyName || appInfo.productName}`));
  args.push('--set-version-string', 'InternalName', sanitize(appInfo.productName));
  args.push('--set-version-string', 'OriginalFilename', sanitize(`${productName}.exe`));
  args.push('--set-version-string', 'CompanyName', sanitize(appInfo.companyName || appInfo.productName));

  // File & product version
  // Phiên bản Windows chỉ nhận số: bỏ hậu tố pre-release ("1.3.0-beta.1").
  const numericVersion = (v) => String(v || '').split('-')[0].split('+')[0];
  const fileVersion = numericVersion(appInfo.shortVersion || appInfo.buildVersion) || '1.0.0';
  const productVersion = numericVersion(appInfo.version) || '1.0.0.0';
  args.push('--set-file-version', fileVersion);
  args.push('--set-product-version', productVersion);

  // Retry with delay (Windows Defender file lock)
  const maxRetries = 4;
  const delays = [2000, 3000, 5000, 8000]; // escalating delays

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    await new Promise(r => setTimeout(r, delays[attempt]));
    try {
      execFileSync(rceditPath, args, { timeout: 30000 });
      console.log(`[afterPack] OK — icon + version strings embedded (attempt ${attempt + 1})`);
      return;
    } catch (err) {
      console.warn(`[afterPack] Attempt ${attempt + 1}/${maxRetries} failed: ${err.message}`);
    }
  }

  console.error('[afterPack] All retries failed — EXE will have no icon/version strings');
};

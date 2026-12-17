const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./db');

/**
 * File APK của app Android "Dịch Cabin", đặt trong volume dữ liệu (không nằm trong repo/ảnh Docker):
 *   docker cp DichCabin-v1.8.8.apk dich-thuat-ai-web-1:/data/apps/dich-cabin.apk
 * Thay bản mới = chép đè file. Chưa có file thì các nút tải trỏ sang trang giới thiệu /dich-cabin.
 */
const DICH_CABIN_APK = path.join(DATA_DIR, 'apps', 'dich-cabin.apk');
const DICH_CABIN_APK_URL = '/tai/dich-cabin.apk';

/** { size, mtime } nếu đã có file APK, ngược lại null. */
function dichCabinApk() {
  try {
    const st = fs.statSync(DICH_CABIN_APK);
    return st.isFile() && st.size > 0 ? { size: st.size, mtime: st.mtimeMs } : null;
  } catch { return null; }
}

module.exports = { DICH_CABIN_APK, DICH_CABIN_APK_URL, dichCabinApk };

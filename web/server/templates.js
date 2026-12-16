/**
 * Danh sách chuyên ngành, đọc thẳng từ ../lib/prompt-templates.js của app desktop
 * để hai bên không bao giờ lệch nhau. eval('require') để webpack của Next không
 * cố bundle file nằm ngoài thư mục web/.
 */
const path = require('path');
const fs = require('fs');

// Danh sách tĩnh trong suốt vòng đời tiến trình: nạp và chuẩn hoá một lần.
let cached = null;

/** Tìm lib/prompt-templates.js: bình thường cwd là web/ (lib nằm ở ../lib); chạy từ gốc repo thì lib nằm ở ./lib. */
function templatesPath() {
  const cands = [
    path.resolve(process.cwd(), '..', 'lib', 'prompt-templates.js'),
    path.resolve(process.cwd(), 'lib', 'prompt-templates.js'),
  ];
  const found = cands.find(p => fs.existsSync(p));
  if (!found) throw new Error(`Không tìm thấy lib/prompt-templates.js (đã tìm: ${cands.join(', ')}). Hãy chạy web từ thư mục web/.`);
  return found;
}

function templateOptions() {
  if (cached) return cached;
  const nodeRequire = eval('require');
  const list = nodeRequire(templatesPath());
  // Bỏ emoji đầu tên ("📄 Mặc định" → "Mặc định"): web không dùng emoji làm biểu tượng.
  cached = list.map(t => ({ id: t.id, name: String(t.name).replace(/^[^\p{L}\p{N}]+/u, '').trim() }));
  return cached;
}

module.exports = { templateOptions };

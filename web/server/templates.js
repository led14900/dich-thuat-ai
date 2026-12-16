/**
 * Danh sách chuyên ngành, đọc thẳng từ ../lib/prompt-templates.js của app desktop
 * để hai bên không bao giờ lệch nhau. eval('require') để webpack của Next không
 * cố bundle file nằm ngoài thư mục web/.
 */
const path = require('path');

function templateOptions() {
  const nodeRequire = eval('require');
  const list = nodeRequire(path.join(process.cwd(), '..', 'lib', 'prompt-templates.js'));
  return list.map(t => ({ id: t.id, name: t.name }));
}

module.exports = { templateOptions };

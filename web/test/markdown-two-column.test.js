const test = require('node:test');
const assert = require('node:assert');
const M = require('../../lib/markdown-two-column.js');
test('khối mã và bảng con được tách ra khỏi bảng 2 cột', () => {
  const md = M.build([{ page: 1, bilingualSections: [
    { original: 'Hello', translation: 'Xin chào' },
    { original: '```python\nprint(1)\n```', translation: '```python\nprint(1)\n```' },
    { original: '| a | b |\n| - | - |', translation: '| x | y |\n| - | - |' },
    { original: 'Bye', translation: 'Tạm biệt' },
  ] }], 'Tiếng Việt');
  assert.ok(md.includes('```python\nprint(1)\n```'));
  assert.ok(!md.includes('```python<br>'));
  assert.ok(md.includes('| a | b |\n| - | - |'));
  assert.equal((md.match(/\| Bản gốc \| Tiếng Việt \|/g) || []).length, 2);
  assert.ok(md.includes('| Hello | Xin chào |'));
  assert.ok(md.includes('| Bye | Tạm biệt |'));
});

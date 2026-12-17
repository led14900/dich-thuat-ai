const test = require('node:test');
const assert = require('node:assert');
const HF = require('../../renderer/js/history-format.js');

test('encode/decode giữ cặp gốc–dịch và số trang gốc', () => {
  const results = [
    { page: 3, markdown: 'x', bilingualSections: [{ original: 'A\n\n---\n\nB', translation: 'Dịch' }] },
    { page: 1, markdown: 'Trang một\n\n---\n\nvẫn trang một' },
    { page: 2, markdown: '', error: 'lỗi', ocrMarkdown: 'ocr' },
  ];
  const raw = HF.encode(results);
  const d = HF.decode(raw, {});
  assert.equal(d.structured, true);
  assert.deepStrictEqual(d.pages.map(p => p.page), [1, 3]);
  assert.deepStrictEqual(d.pages[1].bilingualSections, [{ original: 'A\n\n---\n\nB', translation: 'Dịch' }]);
  assert.equal(d.pages[0].markdown, 'Trang một\n\n---\n\nvẫn trang một');
  assert.ok(!('ocrMarkdown' in d.pages[0]));
  assert.match(d.markdown, /\*Dịch\*/);
});

test('không có trang nào xong thì encode trả chuỗi rỗng', () => {
  assert.equal(HF.encode([{ page: 1, error: 'x' }]), '');
});

test('mục cũ (Markdown thuần) vẫn tách theo pageNumbers', () => {
  const legacy = HF.buildFullMarkdown([{ page: 2, markdown: 'a\n\n---\n\nb' }, { page: 5, markdown: 'c' }]);
  const d = HF.decode(legacy, { pageNumbers: [2, 5] });
  assert.equal(d.structured, false);
  assert.deepStrictEqual(d.pages, [{ page: 2, markdown: 'a\n\n---\n\nb' }, { page: 5, markdown: 'c' }]);
  assert.equal(d.markdown, legacy);
});

test('chuỗi giống JSON nhưng hỏng thì coi là Markdown cũ', () => {
  const d = HF.decode('{"format":"ai-translate-history", hỏng', { pagesProcessed: 1 });
  assert.equal(d.structured, false);
  assert.equal(d.pages.length, 1);
});

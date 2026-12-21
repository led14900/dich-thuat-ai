const { test } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// ../lib cần thư viện docx nằm trong web/node_modules (giống worker).
process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();

const LIB = path.join(__dirname, '..', '..', 'lib');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lib-test-'));

test('markdown: trích dẫn chứa tiêu đề/danh sách, gạch ngang có cách, tiêu đề thụt lề và ===', () => {
  const { parseMarkdown } = require(path.join(LIB, 'markdown-parser'));
  const q = parseMarkdown('> ### Lưu ý\n> - Điểm 1\n> ---\n>5 mg/L');
  assert.deepStrictEqual(q.map(e => e.type), ['heading', 'listItem', 'hr', 'paragraph']);
  assert.strictEqual(q[0].text, 'Lưu ý');
  assert.strictEqual(q[3].runs.map(r => r.text).join(''), '>5 mg/L');

  assert.deepStrictEqual(parseMarkdown('* * *\n- - -\n_ _ _').map(e => e.type), ['hr', 'hr', 'hr']);
  const h = parseMarkdown('  ## **Chương** 1 ##\n# C#');
  assert.deepStrictEqual(h.map(e => [e.type, e.level, e.text]), [['heading', 2, 'Chương 1'], ['heading', 1, 'C#']]);
  assert.deepStrictEqual(parseMarkdown('Tiêu đề\n=====').map(e => [e.type, e.text]), [['heading', 'Tiêu đề']]);
});

test('markdown: code fence thụt lề / ~~~ không nuốt cả trang', () => {
  const { parseMarkdown } = require(path.join(LIB, 'markdown-parser'));
  const els = parseMarkdown('  ```js\ncode\n  ```\nsau đó\n~~~~\nx\n~~~~');
  assert.deepStrictEqual(els.map(e => [e.type, e.text || e.runs?.map(r => r.text).join('')]),
    [['code', 'code'], ['paragraph', 'sau đó'], ['code', 'x']]);
});

test('markdown: $$…$$ kèm chữ không nuốt đoạn sau, nhận số hiệu phương trình', () => {
  const { parseMarkdown } = require(path.join(LIB, 'markdown-parser'));
  const els = parseMarkdown('$$a = 1$$ là giá trị đầu.\nCông thức hai: $$b = 2$$');
  assert.deepStrictEqual(els.map(e => e.type), ['paragraph', 'paragraph']);
  assert.ok(els[0].runs.some(r => r.math && r.text === 'a = 1'));
  const m = parseMarkdown('$$\nx = 1\n$$ (1)');
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].type, 'math');
  assert.match(m[0].latex, /^x = 1 .*\(1\)$/);
});

test('inline: code span nhiều dấu `, ** lẻ không bắt cặp sai, ___ giữa từ, thoát ký tự', () => {
  const { parseInline } = require(path.join(LIB, 'markdown-parser'));
  const code = parseInline('``lệnh `$x$` và [a](b)`` xong');
  assert.strictEqual(code[0].code, true);
  assert.strictEqual(code[0].text, 'lệnh `$x$` và [a](b)');

  const b = parseInline('** Chú thích: Xem **Bảng 1** bên dưới');
  assert.ok(b.find(r => r.bold && r.text === 'Bảng 1'));
  assert.ok(!b.some(r => r.bold && r.text.includes('Chú thích')));

  assert.strictEqual(parseInline('foo___bar và baz___qux').map(r => r.text).join(''), 'foo___bar và baz___qux');
  assert.strictEqual(parseInline('A \\& B, x\\^2, \\<tag\\>').map(r => r.text).join(''), 'A & B, x^2, <tag>');
  // `\#` đã thoát là nội dung: bộ dọn của file Word không được xoá.
  const { stripStrayMarkdown } = require(path.join(LIB, 'docx-generator'));
  const lit = parseInline('\\# 42');
  assert.strictEqual(lit[0].literal, true);
  assert.strictEqual(stripStrayMarkdown(lit[0].text, { literal: lit[0].literal }), '# 42');
});

test('liên kết: URL có ngoặc cân bằng, ảnh lồng trong liên kết, mô tả ảnh không còn dấu Markdown', () => {
  const { parseMarkdown, parseInline } = require(path.join(LIB, 'markdown-parser'));
  const t = parseInline('[Python](https://en.wikipedia.org/wiki/Python_(lang)) và [![Mô tả](img.png)](https://example.com)')
    .map(r => r.text).join('');
  assert.strictEqual(t, 'Python (https://en.wikipedia.org/wiki/Python_(lang)) và [Hình ảnh: Mô tả] (https://example.com)');
  const img = parseMarkdown('![*Hình 1*: Sơ đồ](a_(1).png)')[0];
  assert.deepStrictEqual([img.type, img.alt], ['image', 'Hình 1: Sơ đồ']);
});

test('bảng: không tách | trong công thức và code, giữ tiền đô, \\\\| vẫn tách ô', () => {
  const { parseMarkdown } = require(path.join(LIB, 'markdown-parser'));
  const t = parseMarkdown('| $P(A|B)$ | 0.5 |\n|---|---|\n| `a | b` | OR |\n| $5 | $10 |\n| a\\\\| b |')[0];
  assert.strictEqual(t.type, 'table');
  assert.deepStrictEqual(t.rows.map(r => r.length), [2, 2, 2, 2]);
  assert.ok(t.rows[0][0].runs.some(r => r.math && r.text === 'P(A|B)'));
  assert.strictEqual(t.rows[1][0].text, 'a | b');
  assert.deepStrictEqual(t.rows[2].map(c => c.text), ['$5', '$10']);
});

test('song ngữ dựng lại: CRLF, dòng trống có khoảng trắng, đường kẻ *** không thành bản dịch', () => {
  const { reconstructBilingualSections } = require(path.join(LIB, 'docx-generator'));
  assert.deepStrictEqual(reconstructBilingualSections('A\r\n\r\n*a*\n  \n***\n\nB'), [
    { original: 'A', translation: 'a' },
    { original: '***\n\nB', translation: '' },
  ]);
});

test('file Word: bảng lệch cột được đệm, trang kết thúc bằng bảng vẫn hợp lệ, chân trang không "undefined"', async () => {
  const DocxGenerator = require(path.join(LIB, 'docx-generator'));
  // JSZip thay cho lệnh unzip: chạy được cả trên Windows và image Docker tối giản.
  const JSZip = require('jszip');
  const dir = tmpDir();
  const out = path.join(dir, 'a.docx');
  fs.writeFileSync(out, 'bản cũ');
  await new DocxGenerator({ translateMode: 'clean', translateLanguage: 'Tiếng Việt' })
    .generate([{ markdown: '| A | B | C |\n|---|---|---|\n| 1 |' }], out);
  const zip = await JSZip.loadAsync(fs.readFileSync(out));
  const xml = await zip.file('word/document.xml').async('string');
  const rows = xml.match(/<w:tr>|<w:tr /g) || [];
  assert.strictEqual(rows.length, 2);
  assert.strictEqual((xml.match(/<w:tc>/g) || []).length, 6, 'hàng thiếu cột phải được đệm ô trống');
  assert.match(xml, /<w:tblHeader/);
  assert.match(xml, /<\/w:tbl>\s*<w:p/, 'phần tử cuối của section không được là bảng');
  const footer = await zip.file('word/footer1.xml').async('string');
  assert.ok(!footer.includes('undefined'));
  assert.ok(footer.includes('Trang gốc 1'));
  // Ghi qua file tạm rồi rename: không để lại file tạm.
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.docx']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('tách bản dịch: <translation> giữa tài liệu, nhiều khối code, khối song ngữ rời', () => {
  const u = require(path.join(LIB, 'providers', 'translate-utils'));
  const doc = 'Đoạn đầu dài.'.repeat(30) + '\n\n<translation>giữa trang</translation> cuối';
  assert.strictEqual(u.extractTranslation(doc, 'X'), doc);
  const twoBlocks = '```\na\n```\n\nchữ\n\n```\nb\n```';
  assert.strictEqual(u.extractTranslation(twoBlocks, 'X'), twoBlocks);
  // Chữ lạ chen giữa </original> và <translation>: không lọt thẻ giao thức.
  const secs = u.extractBilingualTranslation(
    '<original>A</original> ghi chú <translation>a</translation>\n<original>B</original> x <translation>b</translation>', 'A\n\nB');
  assert.deepStrictEqual(secs.map(s => s.translation), ['a', 'b']);
  // Một khối duy nhất bị cắt; thẻ thật của tài liệu được giữ.
  const one = u.extractBilingualTranslation('<section><original>A <div></original><translation>a <div> dở</transl', 'A');
  assert.deepStrictEqual(one, [{ original: 'A <div>', translation: 'a <div> dở' }]);
  assert.strictEqual(u.formatBilingualOutput([{ original: 'A', translation: '' }, { original: '', translation: 'b' }]), 'A\n\n  → b');
});

test('provider: [DONE] không cần dòng trống, cảnh báo song ngữ không lặp, usage kiểu chuỗi/input_tokens', async () => {
  const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
  const p = new OpenAICompatibleProvider('https://x/v1', 'k', 'm');
  const acc = p._createSseAccumulator(null);
  acc.push('data: {"choices":[{"delta":{"content":"A"}}]}\n\ndata: [DONE]\n');
  assert.strictEqual(acc.done, true);

  assert.deepStrictEqual(
    p._extractUsageStats({ usage: { input_tokens: '10', output_tokens: '5' } }),
    { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUSD: 0 });

  const realFetch = global.fetch;
  try {
    global.fetch = async () => new Response(
      'data: {"choices":[{"delta":{"content":"<section><original>Hi</original><translation>Chào</translation></section>"},"finish_reason":"length"}]}\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
    const r = await p.translateTextStream('Hi', 'vi', 'auto', true, null);
    assert.strictEqual((r.text.match(/Trang này có thể thiếu nội dung/g) || []).length, 1);
    assert.strictEqual(r.bilingualSections.length, 2);

    // Bóc thẻ ra rỗng: là lỗi, không phải bản dịch trắng.
    global.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"<translation> </translation>"}}]}\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(p.translateTextStream('Hello', 'vi', 'auto', false, null), /bản dịch rỗng/);
  } finally {
    global.fetch = realFetch;
  }
});

test('provider: 400 "at most N" hạ max_tokens thay vì xoá; HTTP thường tới máy ngoài bị chặn', async () => {
  const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
  const p = new OpenAICompatibleProvider('https://x/v1', 'k', 'm');
  const bodies = [];
  const realFetch = global.fetch;
  try {
    global.fetch = async (url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) {
        return new Response('{"error":{"message":"max_tokens is too large: 65535. This model supports at most 16384 completion tokens"}}', { status: 400 });
      }
      return new Response('data: {"choices":[{"delta":{"content":"<translation>Chào</translation>"},"finish_reason":"stop"}]}\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
    };
    const r = await p.translateTextStream('Hi', 'vi', 'auto', false, null);
    assert.strictEqual(r.text, 'Chào');
    assert.strictEqual(bodies[1].max_tokens, 16384);
  } finally {
    global.fetch = realFetch;
  }
  await assert.rejects(new OpenAICompatibleProvider('http://api.example.com/v1', 'k', 'm')._validateConfig(), /https/);
  await new OpenAICompatibleProvider('http://127.0.0.1:4010/v1', 'k', 'm')._validateConfig();
  await new OpenAICompatibleProvider('http://ollama:11434/v1', '', 'm')._validateConfig();
});

test('Gemini/Vertex: chặn ở mức prompt báo đúng lý do, region chữ hoa, model lạ không mượn giá', () => {
  const GeminiAPIProvider = require(path.join(LIB, 'providers', 'gemini-api'));
  const VertexAIProvider = require(path.join(LIB, 'providers', 'vertex-ai'));
  const g = new GeminiAPIProvider('k', 'gemini-2.5-flash');
  assert.strictEqual(g._parseStreamChunk({ promptFeedback: { blockReason: 'SAFETY' } }).finishReason, 'SAFETY');
  assert.deepStrictEqual(g._getThinkingConfig(), { thinkingBudget: 0 });
  assert.deepStrictEqual(new GeminiAPIProvider('k', 'gemini-2.5-pro')._getThinkingConfig(), { thinkingBudget: 128 });
  const v = new VertexAIProvider('p', 'Global', 'gemini-9-unknown', '{}');
  assert.strictEqual(v.apiEndpoint, 'https://aiplatform.googleapis.com');
  const u = v._extractUsageStats({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
  assert.strictEqual(u.costUSD, 0);
  assert.strictEqual(u.costUnknown, true);
});

test('engine: ô model trống dùng model trong Cài đặt; khoá cache không chứa API key dạng rõ', () => {
  const { buildProvider } = require(path.join(LIB, 'ai-translate-engine'));
  const settings = { getAll: () => ({ openaiCompatible: { baseUrl: 'https://x/v1', apiKey: 'sk-bí-mật', model: 'm1' } }) };
  assert.strictEqual(buildProvider('openai-compatible', settings, '  ').model, 'm1');
  assert.strictEqual(buildProvider('openai-compatible', settings, ' m2 ').model, 'm2');
});

test('lưu trữ JSON: file hỏng không có .bak không bị chép thành .bak; khoá tài liệu theo hệ điều hành', async () => {
  const store = require(path.join(LIB, 'atomic-json-store'));
  const dir = tmpDir();
  const f = path.join(dir, 'h.json');
  fs.writeFileSync(f, '{hỏng');
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.deepStrictEqual(await store.readJsonSafe(f, { history: [] }), { history: [] });
  } finally {
    console.error = origErr;
  }
  await store.writeJsonAtomic(f, { history: [1] });
  assert.ok(!fs.existsSync(f + '.bak'), 'file hỏng bị chép thành bản dự phòng');
  assert.strictEqual(store.documentKeyFor('/data/Report.pdf', 'linux'), '/data/Report.pdf');
  assert.match(store.documentKeyFor('/data/Report.pdf', 'win32'), /report\.pdf$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('lịch sử/thống kê: JSON null, updateEntry không đổi id, xoá thống kê không xoá nhầm khi thiếu đường dẫn', async () => {
  const HistoryManager = require(path.join(LIB, 'history-manager'));
  const StatsManager = require(path.join(LIB, 'stats-manager'));
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'translation_history.json'), 'null');
  fs.writeFileSync(path.join(dir, 'translation_stats.json'), 'null');
  const h = new HistoryManager(dir);
  assert.deepStrictEqual((await h.getAll()).items, []);
  const id = await h.addEntry({ inputFile: '/a/x.pdf', markdownContent: 'x' });
  assert.strictEqual(await h.updateEntry(id, { id: 'khác', inputFile: '/a/y.pdf' }), true);
  const [item] = (await h.getAll()).items;
  assert.strictEqual(item.id, id);
  assert.strictEqual(item.documentKey, require(path.join(LIB, 'atomic-json-store')).documentKeyFor('/a/y.pdf'));
  assert.strictEqual(await h.deleteEntry('không-có'), null);

  const s = new StatsManager(dir);
  assert.deepStrictEqual(await s.getAll(), []);
  const now = new Date().toISOString();
  await s.addRecord({ timestamp: now, totalTokens: 'abc' });
  assert.strictEqual((await s.getAll())[0].totalTokens, 0);
  const r = await s.deleteForHistoryEntries([{ timestamp: now }]);
  assert.strictEqual(r.deletedCount, 0, 'thiếu cả documentKey lẫn đường dẫn thì không được xoá');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkpoint: runId lạ bị từ chối thay vì bị sửa thành id khác', () => {
  const RunCheckpointManager = require(path.join(LIB, 'run-checkpoint-manager'));
  const dir = tmpDir();
  const m = new RunCheckpointManager(dir);
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.strictEqual(m.append('job.1', { page: 1 }), false);
  } finally {
    console.error = origErr;
  }
  assert.strictEqual(m.append('job1', { page: 1 }), true);
  assert.strictEqual(m.append('job1', { page: 2 }), true);
  assert.deepStrictEqual(m.read('job1').map(r => r.page), [1, 2]);
  assert.strictEqual(m.saveMeta('job1', { filePath: '/a.pdf' }), true);
  assert.strictEqual(m.readMeta('job1').filePath, '/a.pdf');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('chế độ dịch: resolveMode(null) không ném lỗi', () => {
  const { resolveMode } = require(path.join(LIB, 'translate-output-mode'));
  assert.strictEqual(resolveMode(null), 'bilingual');
});

test('lịch sử: nội dung tách ra file riêng, tự chuyển dữ liệu cũ, ghi lặp sau sự cố không tạo mục trùng', async () => {
  const zlib = require('zlib');
  const HistoryManager = require(path.join(LIB, 'history-manager'));
  const StatsManager = require(path.join(LIB, 'stats-manager'));
  const dir = tmpDir();
  const histFile = path.join(dir, 'translation_history.json');
  const contentDir = path.join(dir, 'translation_history_content');
  // Định dạng cũ: markdownData gzip+base64 nhúng trong JSON.
  fs.writeFileSync(histFile, JSON.stringify({ history: [
    { id: 'old-1', inputFile: '/a.pdf', runId: 'r0', markdownData: zlib.gzipSync('# cũ').toString('base64') },
    { id: 'old-2', markdownData: null },
  ] }));
  const h = new HistoryManager(dir);
  const { items } = await h.getAll();
  assert.deepStrictEqual(items.map(i => Object.keys(i).sort()), [['id', 'inputFile', 'runId'], ['id']]);
  assert.strictEqual(await h.getMarkdown('old-1'), '# cũ');
  await h._migration;
  const onDisk = JSON.parse(fs.readFileSync(histFile, 'utf8')).history;
  assert.ok(!('markdownData' in onDisk[0]), 'nội dung vẫn nằm trong file JSON');
  assert.strictEqual(fs.readdirSync(contentDir).length, 1);
  assert.strictEqual(await new HistoryManager(dir).getMarkdown('old-1'), '# cũ');

  // Lượt ghi khôi phục lặp lại (app tắt trước khi kịp đánh dấu checkpoint).
  const rec = { inputFile: '/b.pdf', status: 'interrupted', runId: 'r1', totalTokens: 7, costUSD: 0.1, elapsedMs: 1234, markdownContent: 'x' };
  const a = await h.addEntry(rec);
  assert.strictEqual(await h.addEntry({ ...rec }), a);
  assert.strictEqual((await h.getAll()).total, 3);
  // Lượt 'retry' trùng số liệu là hai lần thật, không được gộp.
  const s = new StatsManager(dir);
  await s.addRecord(rec);
  await s.addRecord({ ...rec });
  await s.addRecord({ runId: 'r1', status: 'retry', totalTokens: 1 });
  await s.addRecord({ runId: 'r1', status: 'retry', totalTokens: 1 });
  assert.strictEqual((await s.getAll()).length, 3);

  assert.strictEqual(await h.updateEntry(a, { markdownContent: 'y', markdownFile: '../x' }), true);
  assert.strictEqual(await h.getMarkdown(a), 'y');
  assert.strictEqual(fs.readdirSync(contentDir).length, 2, 'file nội dung cũ chưa được xoá');
  await h.deleteEntry(a);
  assert.strictEqual(fs.readdirSync(contentDir).length, 1);
  await h.clearAll();
  assert.ok(!fs.existsSync(contentDir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cài đặt: máy không có kho khoá thì ghi khoá có nhãn plain: và báo cờ; có kho khoá thì mã hoá lại', () => {
  const Module = require('module');
  const dir = tmpDir();
  const ss = { ok: false, fail: false };
  const electron = {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => ss.ok,
      encryptString: (t) => { if (ss.fail) throw new Error('hỏng'); return Buffer.from('E' + t); },
      decryptString: (b) => b.toString().slice(1),
    },
  };
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? electron : origLoad.call(this, req, ...rest); };
  const origErr = console.error; const origWarn = console.warn;
  console.error = () => {}; console.warn = () => {};
  try {
    const modPath = require.resolve(path.join(LIB, 'settings-manager'));
    delete require.cache[modPath];
    const SettingsManager = require(modPath);
    const file = path.join(dir, 'pdf-ai-converter-settings.json');
    const m = new SettingsManager();
    assert.strictEqual(m.saveAll({ geminiAPI: { apiKey: 'K1' } }), true);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).geminiAPI.apiKey, 'plain:K1');
    assert.strictEqual(m.getAll().secretsStoredInsecurely, true);
    // Cờ chỉ để đọc, không lưu xuống file dù renderer gửi ngược lại.
    assert.strictEqual(m.saveAll(m.getAll()), true);
    assert.ok(!('secretsStoredInsecurely' in JSON.parse(fs.readFileSync(file, 'utf8'))));

    // Nạp lại khi kho khoá đã có: lần lưu sau mã hoá, không giữ dạng rõ.
    ss.ok = true;
    const m2 = new SettingsManager();
    assert.strictEqual(m2.getAll().geminiAPI.apiKey, 'K1');
    assert.strictEqual(m2.saveAll({ theme: 'light' }), true);
    const enc = JSON.parse(fs.readFileSync(file, 'utf8')).geminiAPI.apiKey;
    assert.match(enc, /^enc:/);
    assert.strictEqual(m2.getAll().secretsStoredInsecurely, false);

    // Mã hoá ném lỗi: không ghi dạng rõ; khoá không đổi thì giữ ciphertext cũ.
    ss.fail = true;
    assert.strictEqual(m2.saveAll({ theme: 'dark' }), true);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).geminiAPI.apiKey, enc);
    assert.strictEqual(m2.saveAll({ geminiAPI: { apiKey: 'K2' } }), false);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).geminiAPI.apiKey, enc);
  } finally {
    Module._load = origLoad;
    console.error = origErr; console.warn = origWarn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('provider: chỉ gửi lại POST khi chắc request chưa đi; lỗi mơ hồ tối đa 1 lần, lỗi cố định không thử lại', async () => {
  const BaseProvider = require(path.join(LIB, 'providers', 'base-provider'));
  const { classifyFetchError } = BaseProvider;
  const netErr = code => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
  assert.strictEqual(classifyFetchError(netErr('ECONNREFUSED')), 'pre-send');
  assert.strictEqual(classifyFetchError(netErr('ENOTFOUND')), 'pre-send');
  assert.strictEqual(classifyFetchError(netErr('ECONNRESET')), 'ambiguous');
  assert.strictEqual(classifyFetchError(netErr('UND_ERR_SOCKET')), 'ambiguous');
  assert.strictEqual(classifyFetchError(netErr('CERT_HAS_EXPIRED')), 'permanent');
  assert.strictEqual(classifyFetchError(new TypeError('Invalid URL')), 'permanent');

  const p = Object.create(BaseProvider.prototype);
  p._delay = async () => {};
  const realFetch = global.fetch;
  try {
    for (const [code, expectCalls] of [['ECONNREFUSED', 4], ['ECONNRESET', 2], ['CERT_HAS_EXPIRED', 1]]) {
      let calls = 0;
      global.fetch = async () => { calls++; throw netErr(code); };
      await assert.rejects(p._fetchWithRetry('https://x', { method: 'POST' }, 3));
      assert.strictEqual(calls, expectCalls, code);
    }
  } finally {
    global.fetch = realFetch;
  }
});

test('inline: dòng OCR rất dài nhiều cụm định dạng chạy gần tuyến tính, kết quả không đổi', () => {
  const { parseInline } = require(path.join(LIB, 'markdown-parser'));
  assert.deepStrictEqual(parseInline('**a** *b* __c__ `d` ~~e~~').map(r => [r.text, !!r.bold, !!r.italic, !!r.code, !!r.strike]),
    [['a', true, false, false, false], [' ', false, false, false, false], ['b', false, true, false, false],
      [' ', false, false, false, false], ['c', true, false, false, false], [' ', false, false, false, false],
      ['d', false, false, true, false], [' ', false, false, false, false], ['e', false, false, false, true]]);
  for (const unit of ['**a** ', '**a** *x ', '__a__ _x ', '`a` ~~b~~ ', '*']) {
    const line = unit.repeat(20000);
    const t = Date.now();
    const runs = parseInline(line);
    assert.ok(Date.now() - t < 1500, `quá chậm với "${unit}"`);
    assert.ok(runs.length > 0);
  }
});

test('song ngữ: model chỉ trả số khối + bản dịch, nguyên văn lấy từ nguồn; phản hồi kiểu cũ vẫn đọc được', () => {
  const u = require(path.join(LIB, 'providers', 'translate-utils'));
  const src = '# Title\n\nPara one.\n\n```\ncode\n\nmore\n```\n\nLast';
  assert.deepStrictEqual(u.splitSourceBlocks(src), ['# Title', 'Para one.', '```\ncode\n\nmore\n```', 'Last']);
  const prompt = u.buildBilingualTranslatePrompt(src, 'Vietnamese');
  assert.match(prompt, /<block id="4">\nLast\n<\/block>/);
  assert.match(prompt, /never copy the source text/);
  const raw = '<section><original>2</original><translation>Đoạn một.</translation></section>'
    + '<section><original>1</original><translation># Tiêu đề</translation></section>'
    + '<section><original>4</original><translation>Cuối dở';
  assert.deepStrictEqual(u.extractBilingualTranslation(raw, src), [
    { original: '# Title', translation: '# Tiêu đề' },
    { original: 'Para one.', translation: 'Đoạn một.' },
    { original: '```\ncode\n\nmore\n```', translation: '```\ncode\n\nmore\n```' },
    { original: 'Last', translation: 'Cuối dở' },
  ]);
  // Kiểu cũ (model tự chép nguyên văn).
  assert.deepStrictEqual(u.extractBilingualTranslation(
    '<section><original>A</original><translation>a</translation></section>', 'A').map(s => s.translation), ['a']);
});

test('song ngữ dựng lại từ Lịch sử: bản dịch nhiều đoạn (mỗi đoạn bọc *…*) vẫn là một cặp', () => {
  const { reconstructBilingualSections } = require(path.join(LIB, 'docx-generator'));
  assert.deepStrictEqual(reconstructBilingualSections('Gốc 1\r\n\r\n*Dịch 1a*\r\n\r\n*Dịch 1b*\r\n\r\nGốc 2\n\n*Dịch 2*'), [
    { original: 'Gốc 1', translation: 'Dịch 1a\n\nDịch 1b' },
    { original: 'Gốc 2', translation: 'Dịch 2' },
  ]);
});

test('mẫu prompt: giữ nguyên id/tên, mọi prompt dựng từ khung chung đủ quy tắc chính, nhãn trung lập', () => {
  const templates = require(path.join(LIB, 'prompt-templates'));
  const ep = require(path.join(LIB, 'extract-prompt'));
  assert.deepStrictEqual(templates.map(t => t.id), ['default', 'medical', 'legal', 'scientific', 'literature', 'technical',
    'finance', 'education', 'logistics', 'construction', 'marketing', 'news', 'pharmaceutical', 'hr-resume',
    'manufacturing', 'agriculture', 'electronics', 'tourism', 'company-profile']);
  for (const t of templates) {
    assert.strictEqual(t.builtin, true);
    assert.strictEqual(t.name, `${t.icon} ${t.label}`);
    assert.ok(t.group && t.description, t.id);
  }
  const prompts = [ep.DEFAULT_EXTRACT_PROMPT, ...templates.filter(t => t.prompt).map(t => t.prompt)];
  assert.strictEqual(prompts.length, 19);
  for (const p of prompts) {
    for (const rule of ['keeping the original language (do NOT translate)', 'Extract ALL text visible on the page',
      'Recreate tables', 'Do NOT add explanations', 'do NOT wrap the whole output in a code fence',
      '[IMAGE: short description]', 'If the page is blank, output: [BLANK PAGE]']) {
      assert.ok(p.includes(rule), `thiếu "${rule}"`);
    }
    assert.ok(!/Trang trắng|Hình ảnh|Hình minh họa|Sơ đồ|Bản vẽ|\[Ảnh:/.test(p), 'còn nhãn tiếng Việt trong prompt trích xuất');
    assert.ok(p.length < 1500, `prompt quá dài (${p.length})`);
  }
  // Chỉ "Văn học" không giữ header/footer, như trước.
  assert.deepStrictEqual(templates.filter(t => t.prompt && !t.prompt.includes('headers, footers: include them as-is')).map(t => t.id), ['literature']);
  assert.strictEqual(require(path.join(LIB, 'ai-translate-engine')).DEFAULT_EXTRACT_PROMPT, ep.DEFAULT_EXTRACT_PROMPT);
  for (const s of ['[BLANK PAGE]', ' [Trang trắng]\n', '[blank page]']) assert.strictEqual(ep.isBlankPageMarker(s), true, s);
  assert.strictEqual(ep.isBlankPageMarker('[BLANK PAGE] và chữ'), false);
});

test('file Word: tài liệu chữ ghi "Phần gốc N" thay cho "Trang gốc N"', async () => {
  const DocxGenerator = require(path.join(LIB, 'docx-generator'));
  const JSZip = require('jszip');
  const dir = tmpDir();
  const out = path.join(dir, 'p.docx');
  await new DocxGenerator({ translateMode: 'clean', translateLanguage: 'Tiếng Việt', unitLabel: 'Phần' })
    .generate([{ page: 1, markdown: 'Xin chào' }, { page: 2, markdown: '', error: 'hỏng' }], out);
  const zip = await JSZip.loadAsync(fs.readFileSync(out));
  const footers = await Promise.all(Object.keys(zip.files).filter(f => /^word\/footer\d+\.xml$/.test(f))
    .map(f => zip.file(f).async('string')));
  assert.ok(footers.some(f => f.includes('Phần gốc 1')));
  assert.ok(!footers.some(f => f.includes('Trang gốc')));
  assert.match(await zip.file('word/document.xml').async('string'), /\[Phần 2 — lỗi: hỏng\]/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inline: dãy dấu * rất dài không còn O(n²)', () => {
  const { parseInline } = require(path.join(LIB, 'markdown-parser'));
  const t = Date.now();
  const runs = parseInline('*'.repeat(80000));
  assert.ok(Date.now() - t < 1500, `quá chậm: ${Date.now() - t} ms`);
  assert.ok(runs.length > 0);
});

test('song ngữ: rào đóng dài hơn rào mở, dự phòng không cắt đôi khối code, văn xuôi sau rào vẫn phải dịch', () => {
  const u = require(path.join(LIB, 'providers', 'translate-utils'));
  assert.deepStrictEqual(u.splitSourceBlocks('```\na\n\nb\n````\n\nX\n\nY'), ['```\na\n\nb\n````', 'X', 'Y']);
  // Phản hồi không theo giao thức: ghép theo khối như lúc dựng prompt, code có dòng trống vẫn một khối.
  assert.deepStrictEqual(u.alignFallbackBilingual('```\na\n\nb\n```\n\nFin\n\nEnd', '```\na\n\nb\n```\n\nHết\n\nCuối'), [
    { original: '```\na\n\nb\n```', translation: '```\na\n\nb\n```' },
    { original: 'Fin', translation: 'Hết' },
    { original: 'End', translation: 'Cuối' },
  ]);
  const src = '```\ncode\n```\nProse after\n\nZ\n\n~~~\nx\n~~~';
  const secs = u.extractBilingualTranslation('<section><original>2</original><translation>z</translation></section>', src);
  assert.deepStrictEqual(secs.map(s => s.translation), ['', 'z', '~~~\nx\n~~~']);
});

test('provider: vượt context khi đã đặt trần max_tokens thì không gửi lại mà bỏ trần; đọc body lỗi có đồng hồ', async () => {
  const OpenAICompatibleProvider = require(path.join(LIB, 'providers', 'openai-compatible'));
  const realFetch = global.fetch;
  const bodies = [];
  try {
    global.fetch = async (url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) return new Response('{"error":{"message":"context length too large: max_tokens exceeds available space"}}', { status: 400 });
      return new Response('{}', { status: 200 });
    };
    const p = new OpenAICompatibleProvider('http://127.0.0.1:9/v1', 'k', 'm', { maxTokens: 512 });
    const trace = [];
    const guard = { armConnect() {}, armIdle: () => trace.push('arm'), disarm: () => trace.push('disarm') };
    const r = await p._fetchWithRetry('http://127.0.0.1:9/v1/chat/completions',
      { method: 'POST', body: JSON.stringify(p._buildTextRequestBody('x')), guard }, 0);
    assert.strictEqual(r.status, 400);
    assert.strictEqual(bodies.length, 1);
    assert.strictEqual(bodies[0].max_tokens, 512);
    assert.deepStrictEqual(trace.slice(-2), ['arm', 'disarm']);
    // Trần mặc định (không đặt maxTokens): vẫn bỏ max_tokens để endpoint tự dùng phần context còn lại, như trước.
    bodies.length = 0;
    const d = new OpenAICompatibleProvider('http://127.0.0.1:9/v1', 'k', 'm');
    const r2 = await d._fetchWithRetry('http://127.0.0.1:9/v1/chat/completions',
      { method: 'POST', body: JSON.stringify(d._buildTextRequestBody('x')) }, 0);
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(bodies.length, 2);
    assert.ok(!('max_tokens' in bodies[1]));
  } finally {
    global.fetch = realFetch;
  }
});

test('provider: gói lỗi cú pháp mà không có finish_reason vẫn gắn cảnh báo thiếu nội dung', () => {
  const BaseProvider = require(path.join(LIB, 'providers', 'base-provider'));
  const p = Object.create(BaseProvider.prototype);
  const r = p._assertNotTruncated({ text: 'abc', diagnostics: { parseErrors: 2, finishReason: null } }, 'dịch văn bản');
  assert.match(r.truncationWarning, /2 gói dữ liệu/);
  const ok = { text: 'abc', diagnostics: { parseErrors: 0, finishReason: null } };
  assert.strictEqual(p._assertNotTruncated(ok, 'x'), ok);
});

test('bảng 2 cột: bảng GFM không có | ở mép được tách khỏi bảng; |x| trong chữ thì không', () => {
  const M = require(path.join(LIB, 'markdown-two-column.js'));
  const md = M.build([{ page: 1, bilingualSections: [
    { original: 'A | B\n--- | ---\n1 | 2', translation: 'A | B\n--- | ---\n1 | 2' },
    { original: '|x| + |y| = 5', translation: '|x| + |y| = 5' },
  ] }], 'Tiếng Việt');
  assert.ok(md.includes('A | B\n--- | ---\n1 | 2'));
  assert.ok(!md.includes('A \\| B'));
  assert.ok(md.includes('| \\|x\\| + \\|y\\| = 5 |') || md.includes('|x| + |y| = 5 |'));
});

test('file Word: bản dịch tiếng Ả Rập viết từ phải sang trái; bảng căn cột theo Markdown', async () => {
  const DocxGenerator = require(path.join(LIB, 'docx-generator'));
  const JSZip = require('jszip');
  const dir = tmpDir();
  const xmlOf = async (lang, markdown) => {
    const out = path.join(dir, 'x.docx');
    await new DocxGenerator({ translateMode: 'clean', translateLanguage: lang }).generate([{ markdown }], out);
    return (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string');
  };
  const ar = await xmlOf('Arabic', 'مرحبا بالعالم');
  assert.match(ar, /<w:bidi\/>/);
  assert.match(ar, /<w:rtl\/>/);
  const vi = await xmlOf('Vietnamese', '| A | B |\n|:--|--:|\n| 1 | 2 |');
  assert.doesNotMatch(vi, /<w:bidi\/>|<w:rtl\/>/);
  assert.match(vi, /<w:jc w:val="(right|end)"\/>/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('markdown: tab là một cấp danh sách; khối code thụt sâu có rào đóng vẫn là code', () => {
  const { parseMarkdown } = require(path.join(LIB, 'markdown-parser'));
  assert.deepStrictEqual(parseMarkdown('- a\n\t- b\n  - c').map(e => e.indent), [0, 1, 1]);
  const els = parseMarkdown('1. Bước\n\n    ```\n    npm ci\n    ```\nsau');
  assert.deepStrictEqual(els.filter(e => e.type !== 'blank').map(e => [e.type, e.text]), [['listItem', undefined], ['code', 'npm ci'], ['paragraph', undefined]]);
});

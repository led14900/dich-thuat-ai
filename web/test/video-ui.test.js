// Hàm thuần của giao diện Thuyết minh video (web/components/video/subtitles.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

let S;
const load = async () => (S ||= await import('../components/video/subtitles.js'));

const CUES = [
  { i: 1, part: 0, start: 4, end: 6.5, text: 'Second', translated: 'Thứ hai' },
  { i: 0, part: 0, start: 0.5, end: 3.2, text: 'Hello\nworld', translated: 'Xin chào\nthế giới' },
  { i: 2, part: 0, start: 7, end: 9, text: 'A --> B', translated: '' },
];

test('mốc thời gian SRT/VTT và đồng hồ', async () => {
  const { srtTime, vttTime, clock } = await load();
  assert.equal(srtTime(3723.5), '01:02:03,500');
  assert.equal(vttTime(0.0444), '00:00:00.044');
  assert.equal(srtTime(-3), '00:00:00,000');
  assert.equal(clock(75), '1:15');
  assert.equal(clock(3723.9), '1:02:03');
});

test('dựng .srt bản dịch và song ngữ: sắp xếp, gộp dòng, bỏ "-->"', async () => {
  const { buildSrt } = await load();
  const srt = buildSrt(CUES, 'translated');
  assert.equal(srt, [
    '1\n00:00:00,500 --> 00:00:03,200\nXin chào thế giới\n',
    '2\n00:00:04,000 --> 00:00:06,500\nThứ hai\n',
    '3\n00:00:07,000 --> 00:00:09,000\nA → B\n',
  ].join('\n'));
  const bi = buildSrt(CUES, 'bilingual');
  assert.match(bi, /^1\n00:00:00,500 --> 00:00:03,200\nXin chào thế giới\nHello world\n/);
  // Câu chưa có bản dịch: song ngữ chỉ còn một dòng, không lặp.
  assert.match(bi, /3\n00:00:07,000 --> 00:00:09,000\nA → B\n$/);
});

test('dựng .vtt có tiêu đề WEBVTT và dấu chấm', async () => {
  const { buildVtt } = await load();
  const vtt = buildVtt(CUES);
  assert.ok(vtt.startsWith('WEBVTT\n\n00:00:00.500 --> 00:00:03.200\nXin chào thế giới\n'));
  assert.equal((vtt.match(/-->/g) || []).length, 3);
});

test('tìm câu đang chạy bằng tìm nhị phân', async () => {
  const { normalizeCues, activeCueIndex, lastStartedIndex } = await load();
  const cues = normalizeCues(CUES);
  assert.equal(activeCueIndex(cues, 0), -1);
  assert.equal(activeCueIndex(cues, 0.5), 0);
  assert.equal(activeCueIndex(cues, 3.5), -1); // khoảng lặng
  assert.equal(lastStartedIndex(cues, 3.5), 0);
  assert.equal(activeCueIndex(cues, 6.49), 1);
  assert.equal(activeCueIndex(cues, 100), -1);
  assert.equal(lastStartedIndex(cues, 100), 2);
  assert.equal(activeCueIndex([], 1), -1);
  // Danh sách lớn
  const big = Array.from({ length: 10000 }, (_, k) => ({ start: k * 2, end: k * 2 + 1.5 }));
  assert.equal(activeCueIndex(big, 12345.2), 6172);
  assert.equal(activeCueIndex(big, 12345.8), -1);
});

test('tốc độ đọc vừa khe thời gian, giới hạn 1.0–1.7', async () => {
  const { speechRate } = await load();
  assert.equal(speechRate('ngắn', 3), 1);
  assert.equal(speechRate('x'.repeat(28), 1.5), 1.33);
  assert.equal(speechRate('x'.repeat(200), 2), 1.7);
  assert.equal(speechRate('', 2), 1);
  assert.equal(speechRate('abc', 0), 1);
  // Tiếng Trung: ít ký tự hơn cho cùng lượng lời
  assert.ok(speechRate('你好世界你好世界你好', 1.5, 'zh-CN') > speechRate('xin chao!!', 1.5, 'vi-VN'));
});

test('chọn câu cần đọc: bỏ câu đã quá giờ, không đọc lại câu đã đọc', async () => {
  const { normalizeCues, nextSpeechIndex } = await load();
  const cues = normalizeCues(CUES);
  assert.equal(nextSpeechIndex(cues, 0.6, -1), 0);
  assert.equal(nextSpeechIndex(cues, 1, 0), -1);      // đã đọc
  assert.equal(nextSpeechIndex(cues, 3.1, -1), -1);   // sắp hết khe: bỏ
  assert.equal(nextSpeechIndex(cues, 4.2, -1), 1);    // đang chậm: nhảy tới câu mới nhất
  assert.equal(nextSpeechIndex(cues, 0.2, -1), -1);
});

test('đồng bộ âm thanh thuyết minh: lệch quá 0,3 giây thì tua', async () => {
  const { needsResync } = await load();
  assert.equal(needsResync(10, 10.2), false);
  assert.equal(needsResync(10, 10.31), true);
  assert.equal(needsResync(10, 9.6), true);
});

test('phần cuốn chiếu: xem được tới đâu, phần chứa thời điểm, phần chưa lưu', async () => {
  const { readyUntil, partAt, unsavedParts, partsSummary, waitMinutes, mergeCues } = await load();
  const parts = [
    { n: 0, start: 0, end: 300, status: 'done' },
    { n: 1, start: 300, end: 600, status: 'failed' },
    { n: 2, start: 600, end: 900, status: 'running' },
    { n: 3, start: 900, end: 1000, status: 'done' },
  ];
  assert.equal(readyUntil(parts), 600);
  assert.equal(readyUntil(parts.map((p) => ({ ...p, status: 'done' }))), Infinity);
  assert.equal(readyUntil([]), 0);
  assert.equal(readyUntil([], true), Infinity);
  assert.equal(readyUntil([{ n: 0, start: 0, end: 300, status: 'pending' }]), 0);
  assert.equal(partAt(parts, 450).n, 1);
  assert.equal(partAt(parts, 2000).n, 3);
  assert.deepEqual(unsavedParts(parts, [{ n: 0, saved: true }]).map((p) => p.n), [3]);
  assert.deepEqual(unsavedParts(parts, [{ n: 3, saved: true }]).map((p) => p.n), [0]); // so theo n, không theo vị trí
  assert.deepEqual(partsSummary(parts), { total: 4, done: 2, failed: 1, running: [2] });
  assert.equal(waitMinutes(parts, 650), 2);
  assert.equal(waitMinutes(parts, 650, 'ai'), 3);
  const merged = mergeCues([{ i: 0, part: 0, start: 1, end: 2, text: 'a', translated: 'A' }, { i: 1, part: 0, start: 3, end: 4, text: 'c', translated: 'C' }],
    [{ i: 0, part: 1, start: 301, end: 302, text: 'b', translated: 'B' }, { i: 0, part: 0, start: 1, end: 2, text: 'a', translated: 'A2' }]);
  assert.deepEqual(merged.map((c) => c.translated), ['A2', 'C', 'B']);
});

test('nhận link YouTube và chặn dịch vụ có DRM', async () => {
  const { parseYouTubeId, isDrmUrl, fileBase } = await load();
  const id = 'dQw4w9WgXcQ';
  for (const u of [`https://www.youtube.com/watch?v=${id}&t=10s`, `youtu.be/${id}`, `https://m.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`, `https://youtube.com/live/${id}?si=x`, `https://music.youtube.com/watch?v=${id}`]) {
    assert.equal(parseYouTubeId(u), id, u);
  }
  assert.equal(parseYouTubeId('https://vimeo.com/123'), null);
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(parseYouTubeId('https://evil-youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseYouTubeId(''), null);
  assert.equal(isDrmUrl('https://www.netflix.com/watch/81234567'), true);
  assert.equal(isDrmUrl('fptplay.vn/xem-video/abc'), true);
  assert.equal(isDrmUrl(`https://youtu.be/${id}`), false);
  assert.equal(fileBase('Phim: tập 1/2?.mp4'), 'Phim tập 1 2');
  assert.equal(fileBase(''), 'video');
});

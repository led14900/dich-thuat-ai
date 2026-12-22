/**
 * Lồng tiếng video: cắt câu, chia phần, dịch theo lô, tính tiền, ack xoá kết quả, Range, kiểm link,
 * và worker chạy trọn (mock-ai.js thay ProxyAI, fake-yt-dlp.js thay YouTube). Cần ffmpeg/ffprobe trong PATH.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn, execFileSync } = require('child_process');

process.env.NODE_PATH = path.join(__dirname, '..', 'node_modules');
require('module').Module._initPaths();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-video-test-'));
process.env.YTDLP_BIN = path.join(__dirname, 'fake-yt-dlp.js');
process.env.VIDEO_DEMUCS_BIN = path.join(__dirname, 'fake-demucs.js');
process.env.YTDLP_EXTRA_ARGS = '';
process.env.AI_API_KEY = 'test-key';

const { getDb, setSetting, jobDir } = require('../server/db');
const billing = require('../server/billing');
const V = require('../server/video');
const W = require('../worker/video');
const retention = require('../server/retention');

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
const media = { skip: hasFfmpeg ? false : 'cần ffmpeg' };

let mock;
before(async () => {
  mock = spawn(process.execPath, [path.join(__dirname, 'mock-ai.js'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve) => mock.stdout.once('data', d => resolve(/\d+/.exec(d)[0])));
  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
});
after(() => {
  mock?.kill();
  try { getDb().close(); } catch { /* đã đóng */ }
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dich-video-src-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
function makeAudio(name, sec) {
  const f = path.join(scratch, name);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=f=300:d=${sec}`, '-c:a', 'aac', f]);
  return f;
}
function makeVideo(name, sec) {
  const f = path.join(scratch, name);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=160x120:rate=10:duration=${sec}`, '-f', 'lavfi',
    '-i', `sine=f=300:d=${sec}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f]);
  return f;
}
/** Chép file vào data/tmp như route nhận file tải lên. */
function upload(src) {
  const dir = V.uploadTmpDir();
  const p = path.join(dir, 'upload');
  fs.copyFileSync(src, p);
  return { kind: 'file', path: p, name: path.basename(src), mime: 'video/mp4' };
}
function user(email, credit = 50) {
  const u = billing.upsertUserOnLogin({ email });
  getDb().prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(credit * 1e6, u.id);
  return billing.getUserByEmail(email);
}
function claim(jobId) {
  getDb().prepare("UPDATE jobs SET status = 'running', started_at = datetime('now') WHERE id = ?").run(jobId);
  return getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
}
const quiet = () => {};

// ── Hàm thuần ──

test('link: nhận các dạng link YouTube, từ chối Netflix (DRM) và trang khác', () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', 'youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/shorts/dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ?si=x']) {
    assert.deepStrictEqual(V.parseVideoUrl(u), { videoId: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, u);
  }
  assert.throws(() => V.parseVideoUrl('https://www.netflix.com/watch/81234567'), /DRM.*Dịch Cabin/);
  assert.throws(() => V.parseVideoUrl('https://vimeo.com/123'), /chỉ hỗ trợ link YouTube/);
  assert.throws(() => V.parseVideoUrl('https://www.youtube.com/watch?v=short'), /Không nhận ra video/);
  assert.throws(() => V.parseVideoUrl('javascript:alert(1)'), /không hợp lệ/);
});

test('cắt câu phụ đề: hết câu, nghỉ dài, quá 84 ký tự, quá 7 giây', () => {
  const w = (word, start, end) => ({ word, start, end });
  const cues = V.buildCues([w('Hello', 0, 0.3), w('world.', 0.35, 0.7), w('Next', 0.8, 1), w('one', 1.05, 1.3),
    w('after', 2.5, 2.8), w('pause', 2.85, 3.1)]);
  assert.deepStrictEqual(cues.map(c => c.text), ['Hello world.', 'Next one', 'after pause']);
  assert.deepStrictEqual([cues[0].start, cues[0].end], [0, 0.8]);
  const long = Array.from({ length: 40 }, (_, i) => w('word', i * 0.3, i * 0.3 + 0.25));
  for (const c of V.buildCues(long)) {
    assert.ok(c.text.length <= 84, c.text);
    assert.ok(c.end - c.start <= 7.01);
  }
  // Chữ Hán không chèn dấu cách; dấu câu dính chữ trước.
  assert.strictEqual(V.buildCues([w('你', 0, 0.2), w('好', 0.2, 0.4), w('。', 0.4, 0.5)])[0].text, '你好。');
  assert.strictEqual(V.buildCues([w('Yes', 0, 0.2), w(',', 0.2, 0.3), w('sir', 0.3, 0.5)])[0].text, 'Yes, sir');
  // Không có mốc từng từ: tách segment theo câu, chia thời gian theo độ dài.
  // Chữ Trung/Nhật/Hàn: tối đa 40 ký tự; tên riêng Latin xen giữa không đổi giới hạn.
  const zh = Array.from('今天我们讨论明年的预算和生产计划以及市场推广的安排请大家先看第一页的表格然后再提出问题谢谢各位参加会议').map((c, i) => w(c, i * 0.1, i * 0.1 + 0.1));
  const zhCues = V.buildCues([...zh, w('Samsung', 6, 6.3)]);
  assert.ok(zhCues.length > 1 && zhCues.every(c => c.text.length <= 40));
  assert.ok(V.cuesFromSegments([{ start: 0, end: 9, text: '오늘 회의에서는 내년 예산과 생산 계획을 논의하겠습니다, 먼저 첫 페이지의 표를 확인해 주시고 질문을 준비해 주시기 바랍니다' }]).every(c => c.text.length <= 40));
  const seg = V.cuesFromSegments([{ start: 10, end: 14, text: 'One two. Three four five six.' }]);
  assert.strictEqual(seg.length, 2);
  assert.strictEqual(seg[0].start, 10);
  assert.ok(Math.abs(seg.at(-1).end - 14) < 1e-9);
});

test('phụ đề YouTube json3 / vtt', () => {
  const j = V.parseJson3(JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'Hi ' }, { utf8: 'there' }] },
    { tStartMs: 1500, dDurationMs: 1000, segs: [{ utf8: '\n' }] }, { tStartMs: 1800, dDurationMs: 2000, segs: [{ utf8: 'Next' }] }] }));
  assert.deepStrictEqual(j, [{ start: 0, end: 1.8, text: 'Hi there' }, { start: 1.8, end: 3.8, text: 'Next' }]);
  const v = V.parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<c>Hello</c> &amp; bye\n\n00:01:00.000 --> 00:01:01.000 align:start\nA\nB\n');
  assert.deepStrictEqual(v, [{ start: 1, end: 2.5, text: 'Hello & bye' }, { start: 60, end: 61, text: 'A B' }]);
});

test('chia phần: ~300 giây, cắt ở chỗ im lặng gần mốc, phần cuối ngắn gộp vào phần trước', () => {
  assert.deepStrictEqual(V.planParts(200, 300), [{ n: 0, start: 0, end: 200 }]);
  const p = V.planParts(700, 300, [[290, 291], [312, 314], [604, 606]]);
  assert.deepStrictEqual(p.map(x => [x.start, x.end]), [[0, 290.5], [290.5, 605], [605, 700]]);
  // 360 giây: phần thứ hai chỉ 60 giây (< 1/4) nên giữ một phần.
  assert.strictEqual(V.planParts(360, 300).length, 1);
  assert.strictEqual(V.planParts(7200, 300).length, 24);
});

test('đọc kết quả dịch đánh số; giá chép lời ~0,43 USD/giờ; báo giá theo giọng', () => {
  const m = W.parseNumbered('1. Một\n2) Hai\ntiếp\n5. ngoài phạm vi\n3:', 3);
  assert.deepStrictEqual([...m], [[1, 'Một'], [2, 'Hai tiếp']]);
  // Dạng model hay trả thêm: in đậm, ngoặc vuông, gạch ngang.
  assert.deepStrictEqual([...W.parseNumbered('**1.** Một\n[2] Hai\n3 - Ba', 3)], [[1, 'Một'], [2, 'Hai'], [3, 'Ba']]);
  assert.deepStrictEqual([...W.parseNumbered('1. Tỉ lệ là\n3.14 lần\n2. Hai\n3. Ba', 3)], [[1, 'Tỉ lệ là 3.14 lần'], [2, 'Hai'], [3, 'Ba']]);
  const prices = { text: { in: 0.3, out: 2.5 }, transcribe: { in: 2.5, out: 15 }, tts: { in: 0.5, out: 10 }, audioTokensPerSec: 25, markup: 1 };
  // 1 giờ: 90.000 token âm thanh × 2,5 + 14.400 token chữ × 15 = 225.000 + 216.000 micro.
  assert.strictEqual(V.usageCost({ transcribeIn: 90000, transcribeOut: 14400 }, prices), 441000);
  assert.strictEqual(V.usageCost({ transcribeIn: 90000, transcribeOut: 14400 }, { ...prices, markup: 1.5 }), 661500);
  const none = V.estimateVideoMicro({ durationSec: 3600, voice: 'none', prices });
  const ai = V.estimateVideoMicro({ durationSec: 3600, voice: 'ai', prices });
  const caps = V.estimateVideoMicro({ durationSec: 3600, voice: 'none', useCaptions: true, prices });
  assert.ok(caps < none && none < ai, `${caps} < ${none} < ${ai}`);
  assert.ok(Number.isSafeInteger(ai));
  assert.strictEqual(W.effortFor('google/gemini-3.5-flash-lite'), 'minimal');
  assert.strictEqual(W.effortFor('codex/gpt-6-luna'), 'low');
});

test('xếp giọng lồng tiếng: tăng tốc tối đa 1,35, dài hơn nữa thì lấn sang sau', () => {
  const groups = [{ start: 0, end: 2, text: 'a' }, { start: 2, end: 4, text: 'b' }, { start: 4.5, end: 5, text: 'c' }, { start: 12, end: 13, text: 'd' }];
  const p = W.placeVoice(groups, [2.4, 4, 1, 1], 20);
  assert.strictEqual(p[0].at, 0);
  assert.ok(Math.abs(p[0].tempo - 1.2) < 1e-9);
  assert.strictEqual(p[1].at, 2);
  assert.strictEqual(p[1].tempo, 1.35);
  // Câu sau bị lấn: đọc ngay khi câu trước dứt, không chồng tiếng.
  assert.ok(Math.abs(p[2].at - (2 + 4 / 1.35)) < 1e-9);
  assert.strictEqual(p[3].at, 12);
  const r = W.duckRanges(p);
  assert.ok(r.length === 2 && r[0][0] === 0 && r[1][0] > 11);
});

test('dịch theo lô kèm ngữ cảnh, dịch lại câu bị bỏ sót', async () => {
  const cues = Array.from({ length: 45 }, (_, i) => ({ text: i === 41 ? 'Hello DROPONCE' : `Hello ${i}` }));
  const u = await W.translateCues(cues, { model: 'google/gemini-3.5-flash-lite', sourceLang: 'en', targetLang: 'Vietnamese' });
  assert.ok(cues.every(c => c.translated.startsWith('[vi] Xin chào')), JSON.stringify(cues.find(c => !c.translated?.startsWith('[vi]'))));
  assert.strictEqual(cues[41].translated, '[vi] Xin chào DROPONCE');
  // 2 lô + 1 lượt dịch lại câu thiếu, mỗi lượt mock trả 1000/500 token.
  assert.deepStrictEqual(u, { textIn: 3000, textOut: 1500, fallback: 0 });
});

test('xuất Word từ cues gửi lên', async () => {
  const buf = await V.exportDocx({ cues: [{ start: 1, end: 2, text: 'Hello', translated: 'Xin chào' }], mode: 'bilingual', title: 'Thử' });
  assert.strictEqual(buf.subarray(0, 2).toString(), 'PK');
  await assert.rejects(V.exportDocx({ cues: [] }), /Không có phụ đề/);
});

test('nhận multipart theo luồng: trường chữ + file ghi ra đĩa, vượt giới hạn thì 413', async () => {
  const form = new FormData();
  form.append('url', '');
  form.append('targetLang', 'Vietnamese');
  form.append('file', new Blob([Buffer.alloc(300_000, 7)]), 'phim hay.mp4');
  const req = () => new Request('http://x/api/video', { method: 'POST', body: form });
  const dir = V.uploadTmpDir();
  const r = await V.readMultipart(req(), { dir, maxBytes: 1_000_000 });
  assert.strictEqual(r.fields.targetLang, 'Vietnamese');
  assert.deepStrictEqual([r.file.name, r.file.size], ['phim hay.mp4', 300_000]);
  assert.strictEqual(fs.statSync(r.file.path).size, 300_000);
  await assert.rejects(V.readMultipart(req(), { dir, maxBytes: 100_000 }), (e) => e.status === 413);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Tạo job, worker, ack ──

test('tạo job: kiểm định dạng, độ dài, số dư (402), ngôn ngữ', media, async () => {
  const u = user('vid1@gmail.com', 50);
  const a = makeAudio('a.m4a', 20);
  await assert.rejects(V.createVideoJob(u, { ...upload(a), name: 'x.exe' }, { targetLang: 'Vietnamese' }), /Định dạng chưa hỗ trợ/);
  await assert.rejects(V.createVideoJob(u, upload(a), { targetLang: 'Klingon' }), /Ngôn ngữ đích/);
  await assert.rejects(V.createVideoJob(u, upload(a), { targetLang: 'Vietnamese', sourceLang: 'vi' }), /giống nhau/);
  setSetting('video_max_minutes', '1');
  await assert.rejects(V.createVideoJob(u, upload(makeAudio('long.m4a', 70)), { targetLang: 'Vietnamese' }), /vượt giới hạn 1 phút/);
  setSetting('video_max_minutes', '120');
  const poor = user('vid-poor@gmail.com', 0.000001);
  await assert.rejects(V.createVideoJob(poor, upload(a), { targetLang: 'Vietnamese', voice: 'ai' }), (e) => e.status === 402);
  const bad = path.join(scratch, 'bad.mp4');
  fs.writeFileSync(bad, 'không phải video');
  await assert.rejects(V.createVideoJob(u, upload(bad), { targetLang: 'Vietnamese' }), /không có tiếng hoặc bị hỏng/);
  const r = await V.createVideoJob(u, upload(a), { targetLang: 'Vietnamese', sourceLang: 'English', voice: 'browser' });
  assert.ok(r.jobId > 0 && r.estimateMicro > 0 && Math.abs(r.durationSec - 20) < 0.5);
  const j = getDb().prepare('SELECT kind, source_lang, status FROM jobs WHERE id = ?').get(r.jobId);
  assert.deepStrictEqual({ ...j }, { kind: 'video', source_lang: 'en', status: 'queued' });
  assert.ok(fs.existsSync(path.join(jobDir(r.jobId), 'source.m4a')));
  // Video thứ hai không được dựa vào phần số dư đang giữ cho video thứ nhất.
  getDb().prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(Math.ceil(r.estimateMicro * 1.5), u.id);
  await assert.rejects(V.createVideoJob(u, upload(makeAudio('b.m4a', 20)), { targetLang: 'Vietnamese', sourceLang: 'English', voice: 'browser' }),
    (e) => e.status === 402 && /đang giữ/.test(e.message));
  getDb().prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(u.balance_micro, u.id);
});

test('worker: file âm thanh 130 giây → 2 phần (60 + 70), dịch, tính tiền từng phần, ack xoá kết quả', media, async () => {
  setSetting('video_part_seconds', '60');
  const u = user('vid2@gmail.com', 50);
  const r = await V.createVideoJob(u, upload(makeAudio('b.m4a', 130)), { targetLang: 'Vietnamese', sourceLang: 'en', voice: 'none' });
  await W.runVideoJob(claim(r.jobId), { log: quiet });
  const row = V.getVideoJob(r.jobId);
  assert.strictEqual(row.status, 'done', row.error);
  const view = V.jobView(row);
  assert.strictEqual(view.job.status, 'done');
  assert.strictEqual(view.job.parts.length, 2);
  assert.ok(view.job.parts.every(p => p.status === 'done' && !p.audio));
  assert.strictEqual(view.job.ready_until, row.duration_sec);
  assert.ok(view.cues.length > 20);
  for (const c of view.cues) {
    assert.ok(c.translated.startsWith('[vi] Xin chào thế giới'), c.translated);
    assert.ok(c.start >= view.job.parts[c.part].start - 0.01 && c.start < view.job.parts[c.part].end);
  }
  // Mốc thời gian tuyệt đối: câu đầu phần 2 nằm sau ranh giới phần.
  const p1 = view.cues.filter(c => c.part === 1);
  assert.ok(p1.length && p1[0].start >= view.job.parts[1].start);
  assert.deepStrictEqual(V.jobView(row, { fromPart: 1 }).cues.map(c => c.part), p1.map(() => 1));
  // Một dòng sổ cái cho mỗi phần, tổng khớp cost_micro, số dư trừ đúng.
  const ledger = getDb().prepare("SELECT amount_micro, ref FROM ledger WHERE job_id = ? AND kind = 'charge' ORDER BY id").all(r.jobId);
  assert.deepStrictEqual(ledger.map(l => l.ref), [`video:${r.jobId}:0`, `video:${r.jobId}:1`].sort());
  assert.strictEqual(-ledger.reduce((a, l) => a + l.amount_micro, 0), row.cost_micro);
  assert.strictEqual(billing.getUserByEmail('vid2@gmail.com').balance_micro, 50e6 - row.cost_micro);
  assert.ok(row.cost_micro > 0);
  // File gốc và file trung gian đã xoá.
  assert.deepStrictEqual(fs.readdirSync(jobDir(r.jobId)).sort(), ['parts']);
  // Ack phần 0 → phụ đề phần 0 mất; ack phần còn lại → xoá cả job.
  assert.strictEqual(V.ackPart(r.jobId, 0), true);
  assert.deepStrictEqual(V.jobView(V.getVideoJob(r.jobId)).cues, p1); // phần 1 còn nguyên
  assert.ok(!V.getVideoJob(r.jobId).content_purged_at);
  V.ackPart(r.jobId, 1);
  const after = V.getVideoJob(r.jobId);
  assert.ok(after.content_purged_at);
  assert.deepStrictEqual(V.jobView(after).cues, []);
  assert.ok(!fs.existsSync(jobDir(r.jobId)));
  // Chạy lại (giả lập worker khởi động lại) không trừ tiền lần hai.
  setSetting('video_part_seconds', '300');
});

test('worker: YouTube giọng AI → file phần .m4a/.mp4 có phụ đề mềm, Range, không giữ file trọn bộ', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const u = user('vid3@gmail.com', 50);
  const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/abcdefghijk' }, { targetLang: 'Vietnamese', voice: 'ai', aiVoice: 'Puck' });
  await W.runVideoJob(claim(r.jobId), { log: quiet });
  const row = V.getVideoJob(r.jobId);
  assert.strictEqual(row.status, 'done', row.error);
  const view = V.jobView(row);
  assert.deepStrictEqual(view.job.source, { kind: 'youtube', videoId: 'abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'Video thử' });
  assert.ok(view.job.parts[0].audio && view.job.parts[0].video);
  // Máy chủ không giữ file trọn bộ.
  assert.deepStrictEqual(view.job.files, { audio: false, video: false });
  const mp4 = V.partPath(r.jobId, 0, 'video');
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'csv=p=0', mp4]).toString();
  assert.match(streams, /h264,video/);
  assert.match(streams, /aac,audio/);
  assert.match(streams, /mov_text,subtitle/);
  // Có tiền giọng AI trong dòng sổ cái.
  assert.match(getDb().prepare('SELECT note FROM ledger WHERE ref = ?').get(`video:${r.jobId}:0`).note, /giọng AI/);

  const size = fs.statSync(mp4).size;
  const req = (range, q = '?part=0') => new Request(`http://x/api/video/${r.jobId}/media${q}`, { headers: range ? { range } : {} });
  let res = await V.mediaResponse(req('bytes=0-99'), row, 'video');
  assert.strictEqual(res.status, 206);
  assert.strictEqual(res.headers.get('content-range'), `bytes 0-99/${size}`);
  assert.strictEqual((await res.arrayBuffer()).byteLength, 100);
  res = await V.mediaResponse(req('bytes=-10'), row, 'video');
  assert.strictEqual(res.headers.get('content-range'), `bytes ${size - 10}-${size - 1}/${size}`);
  res = await V.mediaResponse(req(`bytes=${size}-`), row, 'video');
  assert.strictEqual(res.status, 416);
  res = await V.mediaResponse(req(null, '?part=7'), row, 'video');
  assert.strictEqual(res.status, 404);
  res = await V.mediaResponse(req(null, ''), row, 'audio');
  assert.strictEqual(res.status, 404); // không có file trọn bộ
  // Phần không bị cắt đuôi sau câu cuối: dài bằng phần gốc.
  const p0 = view.job.parts[0];
  const dur0 = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString());
  assert.ok(Math.abs(dur0 - (p0.end - p0.start)) < 0.6, `p0.mp4 ${dur0}s, phần ${p0.end - p0.start}s`);
  // Hai track riêng (giọng lồng tiếng, nhạc nền) để trình duyệt chỉnh âm lượng: dài bằng phần, giọng là mono.
  assert.ok(p0.voice && p0.bg);
  const voiceF = V.partPath(r.jobId, 0, 'voice');
  const bgF = V.partPath(r.jobId, 0, 'bg');
  const probe = (f, what) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', what, '-of', 'csv=p=0', f]).toString().trim();
  assert.strictEqual(probe(voiceF, 'stream=channels'), '1');
  assert.strictEqual(probe(bgF, 'stream=channels'), '2');
  assert.ok(Math.abs(Number(probe(bgF, 'format=duration')) - (p0.end - p0.start)) < 0.6);
  assert.ok(Math.abs(Number(probe(voiceF, 'format=duration')) - (p0.end - p0.start)) < 0.6);
  res = await V.mediaResponse(new Request(`http://x/api/video/${r.jobId}/audio?part=0&track=voice`), row, 'voice');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(Number(res.headers.get('content-length')), fs.statSync(voiceF).size);
  await res.arrayBuffer();
  // Ack phần 0 → xoá ngay mọi file phần 0; ack hết → xoá cả job.
  V.ackPart(r.jobId, 0);
  assert.ok(!fs.existsSync(mp4) && !fs.existsSync(voiceF) && !fs.existsSync(bgF));
  assert.ok(!V.jobView(V.getVideoJob(r.jobId)).job.parts[0].voice);
  for (const p of view.job.parts) V.ackPart(r.jobId, p.n);
  assert.ok(V.getVideoJob(r.jobId).content_purged_at);
  assert.ok(!fs.existsSync(jobDir(r.jobId)));
  res = await V.mediaResponse(req(null, '?part=0'), V.getVideoJob(r.jobId), 'audio');
  assert.strictEqual(res.status, 410);
});

test('worker: phần lỗi ở bước ghép → thử lại dùng lại chép lời, dịch, giọng AI (không gọi API lại)', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const count = async () => (await fetch(process.env.AI_BASE_URL.replace(/\/v1$/, '') + '/__count')).json();
  const before = await count();
  const orig = V.partPath;
  let failed = false;
  V.partPath = (id, n, kind) => {
    if (kind === 'video' && !failed) { failed = true; throw new Error('ghép thử lỗi'); }
    return orig(id, n, kind);
  };
  try {
    const u = user('vid7@gmail.com', 50);
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/retryretry1' }, { targetLang: 'Vietnamese', voice: 'ai' });
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    assert.ok(failed);
    const p0 = getDb().prepare('SELECT attempts FROM video_parts WHERE job_id = ? AND n = 0').get(r.jobId);
    assert.strictEqual(p0.attempts, 2);
    const after = await count();
    const d = (k) => (after[k] || 0) - (before[k] || 0);
    assert.strictEqual(d('/v1/audio/transcriptions'), 1);
    assert.strictEqual(d('/v1/chat/completions'), 1);
    // Một dòng tính tiền duy nhất cho phần đó.
    assert.strictEqual(getDb().prepare("SELECT COUNT(*) AS n FROM ledger WHERE ref = ?").get(`video:${r.jobId}:0`).n, 1);
    assert.ok(!fs.existsSync(path.join(jobDir(r.jobId), 'work')));
  } finally { V.partPath = orig; }
});

test('worker: tách nhạc nền (Demucs) khi ghép giọng AI; admin tắt thì không cho chọn', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const log = path.join(os.tmpdir(), `demucs-${process.pid}.log`);
  fs.rmSync(log, { force: true });
  process.env.FAKE_DEMUCS_LOG = log;
  try {
    const u = user('vid8@gmail.com', 50);
    assert.strictEqual(V.separationAvailable(), true);
    // Chỉ có nghĩa với giọng AI: giọng trình duyệt thì bỏ qua lựa chọn.
    assert.strictEqual(V.validateOptions({ voice: 'browser', separate: '1' }).separate, false);
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/sepsepsep01' }, { targetLang: 'Vietnamese', voice: 'ai', separate: '1' });
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    const view = V.jobView(row);
    assert.strictEqual(view.job.separate, true);
    assert.ok(view.cues.length > 0);
    assert.ok(view.job.parts.every(p => p.audio && p.video));
    // Mỗi phần tách một lần, có giới hạn luồng CPU.
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.strictEqual(calls.length, view.job.parts.length);
    assert.ok(Number(calls[0]) >= 1);
    setSetting('video_separation', '0');
    assert.strictEqual(V.separationAvailable(), false);
    await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/sepsepsep02' }, { targetLang: 'Vietnamese', voice: 'ai', separate: '1' }), /tách nhạc nền/);
  } finally {
    setSetting('video_separation', '1');
    delete process.env.FAKE_DEMUCS_LOG;
    fs.rmSync(log, { force: true });
  }
});

test('route tạo video chuyển đủ tuỳ chọn (tách nhạc nền, giọng VieNeu) cho createVideoJob', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'api', 'video', 'route.js'), 'utf8');
  assert.match(src, /separate: fields\.separate/);
  assert.match(src, /vieneuVoice: fields\.vieneuVoice/);
});

test('VieNeu: chỉ tiếng Việt; cần VIENEU_URL; nhận ra từ cần phiên âm', () => {
  assert.throws(() => V.validateOptions({ voice: 'vieneu', targetLang: 'English' }), /chỉ đọc tiếng Việt/);
  const o = V.validateOptions({ voice: 'vieneu', targetLang: 'Vietnamese', vieneuVoice: 'Mai Anh', separate: 'true' });
  assert.deepStrictEqual([o.voice, o.engine, o.aiVoice, o.separate], ['ai', 'vieneu', 'Mai Anh', true]);
  assert.strictEqual(V.validateOptions({ voice: 'vieneu', targetLang: 'Vietnamese', vieneuVoice: 'Kore' }).aiVoice, 'Hải Đăng');
  // Giá ước tính: tiền giọng như Giọng AI, cộng lượt phiên âm.
  const p = V.currentPrices();
  assert.ok(V.estimateVideoMicro({ durationSec: 600, voice: 'vieneu', prices: p }) >= V.estimateVideoMicro({ durationSec: 600, voice: 'ai', prices: p }));
  for (const t of ['Xin chào các bạn, hôm nay trời đẹp quá.', 'Người ta nghiêng ngả, khuya khoắt rồi.', 'Năm 2024 có 12 tháng.'])
    assert.strictEqual(W.needsRespell(t), false, t);
  for (const t of ['Mở Google ra xem', 'Giám đốc CEO nói', 'Mạng 5G nhanh', 'Tăng 50%', 'cuộc meeting sáng nay', 'dùng iPhone'])
    assert.strictEqual(W.needsRespell(t), true, t);
});

test('worker: giọng Việt - VieNeu đọc lần lượt, phiên âm từ tiếng Anh, tính tiền giọng như Giọng AI', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const base = process.env.AI_BASE_URL;
  const count = async () => (await fetch(base.replace(/\/v1$/, '') + '/__count')).json();
  delete process.env.VIENEU_URL;
  try {
    const u = user('vid9@gmail.com', 50);
    await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/vieneuvn001' }, { targetLang: 'Vietnamese', voice: 'vieneu' }), /VieNeu/);
    process.env.VIENEU_URL = base; // giả lập: VieNeu và ProxyAI cùng một server mock
    const before = await count();
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/vieneuvn002' }, { targetLang: 'Vietnamese', voice: 'vieneu', vieneuVoice: 'Mai Anh' });
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    assert.strictEqual(row.tts_engine, 'vieneu');
    assert.strictEqual(row.ai_voice, 'Mai Anh');
    const view = V.jobView(row);
    assert.strictEqual(view.job.tts_engine, 'vieneu');
    assert.ok(view.job.parts.every(p => p.audio && p.video && p.voice && p.bg));
    // Phụ đề giữ chữ gốc (phiên âm chỉ dùng cho giọng đọc).
    assert.ok(view.cues.some(c => /number/.test(c.translated)));
    const after = await count();
    assert.ok((after['/v1/audio/speech'] || 0) > (before['/v1/audio/speech'] || 0));
    const note = getDb().prepare('SELECT note FROM ledger WHERE ref = ?').get(`video:${r.jobId}:0`).note;
    assert.match(note, /giọng Việt - VieNeu/);
    assert.doesNotMatch(note, /giọng AI/);
    const job = getDb().prepare('SELECT output_tokens FROM jobs WHERE id = ?').get(r.jobId);
    assert.ok(job.output_tokens > 0);
  } finally { delete process.env.VIENEU_URL; }
});

test('worker: giọng riêng VieNeu (clone) cần xác nhận, đọc bằng giọng clone, xoá giọng mẫu khi xong', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const base = process.env.AI_BASE_URL;
  process.env.VIENEU_URL = base;
  const wav = path.join(os.tmpdir(), `clip-${process.pid}.wav`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', wav]);
  try {
    const u = user('vid10@gmail.com', 50);
    const voiceClip = { name: 'giong.wav', mime: 'audio/wav', data: fs.readFileSync(wav) };
    const opts = { targetLang: 'Vietnamese', voice: 'vieneu', vieneuVoice: 'clone', voiceClip };
    await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/clonevn0001' }, opts), /xác nhận/);
    for (const no of ['false', '0', '', false]) {
      await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/clonevn0001' }, { ...opts, cloneConsent: no }), /xác nhận/);
    }
    await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/clonevn0001' },
      { ...opts, cloneConsent: 'true', voiceClip: { data: fs.readFileSync(wav).subarray(0, 44 + 24000) } }), /ngắn|đọc được/);
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/clonevn0002' }, { ...opts, cloneConsent: 'true' });
    assert.ok(fs.existsSync(V.voiceRefPath(r.jobId)));
    const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', V.voiceRefPath(r.jobId)]).toString());
    assert.ok(dur > 5.5 && dur <= 8.05, `giọng mẫu ${dur}s`);
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    assert.strictEqual(row.ai_voice, 'clone');
    assert.ok(!fs.existsSync(V.voiceRefPath(r.jobId)), 'giọng mẫu phải bị xoá khi job xong');
    const { enrolled, spoken } = await (await fetch(base.replace(/\/v1$/, '') + '/__voices')).json();
    const name = enrolled.find(x => x.startsWith(`dichai-${r.jobId}-`));
    assert.ok(name, 'phải tạo giọng clone trên VieNeu');
    assert.ok(spoken.includes(name), 'phải đọc bằng giọng clone');
    assert.strictEqual(V.jobView(row).job.progress, 1);
    setSetting('video_vieneu_clone', '0');
    assert.strictEqual(V.cloneAvailable(), false);
    await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/clonevn0003' }, { ...opts, cloneConsent: 'true' }), /chưa bật giọng riêng/);
  } finally {
    setSetting('video_vieneu_clone', '1');
    delete process.env.VIENEU_URL;
    fs.rmSync(wav, { force: true });
  }
});

test('cách đọc: tách "từ => cách đọc", thay nguyên từ, từ điển của người dùng', () => {
  assert.deepStrictEqual(W.parseReadings('1. Google => gu gồ\n- "AI" → ây ai\nrác\nnone\nCEO -> xi i âu'),
    [{ term: 'Google', say: 'gu gồ' }, { term: 'AI', say: 'ây ai' }, { term: 'CEO', say: 'xi i âu' }]);
  const r = [{ term: 'AI', say: 'ây ai' }, { term: 'Google AI', say: 'gu gồ ây ai' }, { term: '50%', say: 'năm mươi phần trăm' }];
  assert.strictEqual(W.applyReadings('Google AI và ai đó, tăng 50%. MAIL không đổi', r),
    'gu gồ ây ai và ai đó, tăng năm mươi phần trăm. MAIL không đổi'); // "AI" viết tắt không đụng chữ "ai" tiếng Việt
  assert.strictEqual(W.applyReadings('Tăng 50%, giá $20.', [{ term: '%', say: 'phần trăm' }, { term: '$', say: 'đô la' }]), 'Tăng 50 phần trăm, giá đô la 20.');
  assert.deepStrictEqual(W.parseReadings('2.4GHz => hai phẩy bốn ghi ga héc'), [{ term: '2.4GHz', say: 'hai phẩy bốn ghi ga héc' }]);
  assert.strictEqual(W.needsRespell('CẢM ƠN CÁC BẠN'), false);
  assert.strictEqual(W.applyReadings('Chữ Việt: Ánh AIs', r), 'Chữ Việt: Ánh AIs');
  const o = V.validateOptions({ voice: 'vieneu', targetLang: 'Vietnamese', reviewReadings: 'true',
    lexicon: JSON.stringify([{ term: ' iPhone ', say: 'ai phôn' }, { term: 'iphone', say: 'trùng' }, { term: '', say: 'x' }, { term: 'x'.repeat(80), say: 'y' }]) });
  assert.strictEqual(o.reviewReadings, true);
  assert.deepStrictEqual(o.lexicon, [{ term: 'iPhone', say: 'ai phôn' }]);
  assert.deepStrictEqual(V.validateOptions({ voice: 'vieneu', targetLang: 'Vietnamese', lexicon: '{hỏng' }).lexicon, []);
  const g = V.validateOptions({ voice: 'ai', targetLang: 'Vietnamese', reviewReadings: 'true', lexicon: '[{"term":"a","say":"b"}]' });
  assert.deepStrictEqual([g.reviewReadings, g.lexicon], [false, []]);
});

test('worker: VieNeu dùng từ điển của người dùng, không chờ duyệt khi không có từ mới', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const base = process.env.AI_BASE_URL;
  process.env.VIENEU_URL = base;
  const voices = async () => (await fetch(base.replace(/\/v1$/, '') + '/__voices')).json();
  try {
    const u = user('vid12@gmail.com', 50);
    const mark = (await voices()).spokenText.length;
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/lexiconvn01' }, { targetLang: 'Vietnamese', voice: 'vieneu',
      vieneuVoice: 'Mai Anh', reviewReadings: 'true', lexicon: JSON.stringify([{ term: 'number', say: 'năm bơ từ điển' }]) });
    assert.ok(getDb().prepare('SELECT lexicon_json FROM video_jobs WHERE job_id = ?').get(r.jobId).lexicon_json);
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    const said = (await voices()).spokenText.slice(mark);
    assert.ok(said.some(t => t.includes('năm bơ từ điển')), 'phải đọc theo từ điển');
    assert.ok(!said.some(t => /number|gâu xờ/.test(t)));
    assert.strictEqual(getDb().prepare('SELECT lexicon_json FROM video_jobs WHERE job_id = ?').get(r.jobId).lexicon_json, null);
  } finally { delete process.env.VIENEU_URL; }
});

test('worker: VieNeu chờ người dùng duyệt cách đọc; quá hạn thì đọc theo gợi ý', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  const base = process.env.AI_BASE_URL;
  process.env.VIENEU_URL = base;
  const voices = async () => (await fetch(base.replace(/\/v1$/, '') + '/__voices')).json();
  const opts = { targetLang: 'Vietnamese', voice: 'vieneu', vieneuVoice: 'Mai Anh', reviewReadings: 'true' };
  try {
    const u = user('vid13@gmail.com', 50);
    // 1) Người dùng sửa cách đọc.
    let mark = (await voices()).spokenText.length;
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/reviewvn001' }, opts);
    const run = W.runVideoJob(claim(r.jobId), { log: quiet });
    let review = null;
    for (let i = 0; i < 200 && !review; i++) {
      await new Promise(res => setTimeout(res, 50));
      review = V.jobView(V.getVideoJob(r.jobId)).job.review;
    }
    assert.ok(review, 'phải dừng ở bước duyệt cách đọc');
    assert.deepStrictEqual(review.readings, [{ term: 'number', say: 'nắm bờ' }]); // "Ghost" không có trong câu: bỏ
    assert.ok(review.until > Date.now());
    assert.strictEqual(V.jobView(V.getVideoJob(r.jobId)).job.stage, 'review');
    assert.strictEqual(V.submitReadings(r.jobId, review.part + 1, []), false);
    assert.strictEqual(V.submitReadings(r.jobId, review.part, [{ term: 'number', say: 'nam bơ đã sửa' }]), true);
    assert.strictEqual(V.submitReadings(r.jobId, review.part, []), false, 'chỉ gửi được một lần');
    await run;
    assert.strictEqual(V.getVideoJob(r.jobId).status, 'done');
    let said = (await voices()).spokenText.slice(mark);
    assert.ok(said.some(t => t.includes('nam bơ đã sửa')) && !said.some(t => /number|nắm bờ/.test(t)));

    // 2) Không ai duyệt: hết hạn thì đọc theo gợi ý.
    process.env.VIDEO_REVIEW_WAIT_MS = '1000';
    mark = (await voices()).spokenText.length;
    const r2 = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/reviewvn002' }, opts);
    const t0 = Date.now();
    await W.runVideoJob(claim(r2.jobId), { log: quiet });
    assert.strictEqual(V.getVideoJob(r2.jobId).status, 'done');
    assert.ok(Date.now() - t0 >= 1000);
    said = (await voices()).spokenText.slice(mark);
    assert.ok(said.some(t => t.includes('nắm bờ')) && !said.some(t => /number/.test(t)));
  } finally {
    delete process.env.VIENEU_URL;
    delete process.env.VIDEO_REVIEW_WAIT_MS;
  }
});

test('tiến độ: phần đang đọc giọng tính theo số câu đã đọc', () => {
  const u = user('vid11@gmail.com', 5);
  const d = getDb();
  const jobId = Number(d.prepare(`INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
    input_price_per_m, output_price_per_m, units_total, estimate_micro, status) VALUES (?, 'video', 'x', 'm', 'Vietnamese', 'auto', 'subtitle', 'default', 1, 1, 0, 0, 'running')`).run(u.id).lastInsertRowid);
  d.prepare(`INSERT INTO video_jobs(job_id, source_kind, title, has_video, voice, ai_voice, duration_sec, part_seconds, used_captions, text_model, prices_json)
    VALUES (?, 'youtube', 'x', 1, 'ai', 'Kore', 600, 300, 0, 'm', '{}')`).run(jobId);
  d.prepare("INSERT INTO video_parts(job_id, n, start_sec, end_sec, status) VALUES (?, 0, 0, 300, 'done'), (?, 1, 300, 600, 'running')").run(jobId, jobId);
  d.prepare("UPDATE video_parts SET stage = 'voice', stage_done = 0, stage_total = 40 WHERE job_id = ? AND n = 1").run(jobId);
  const p0 = V.jobView(V.getVideoJob(jobId)).job;
  d.prepare('UPDATE video_parts SET stage_done = 20 WHERE job_id = ? AND n = 1').run(jobId);
  const p1 = V.jobView(V.getVideoJob(jobId)).job;
  assert.deepStrictEqual(p1.stage_progress, { done: 20, total: 40 });
  assert.ok(p1.progress > p0.progress && p1.progress < 1, `${p0.progress} → ${p1.progress}`);
});

test('worker: giọng AI, đoạn không có lời → phần vẫn xong (không gắn phụ đề rỗng)', media, async () => {
  process.env.FAKE_YT_DURATION = '1';
  try {
    const u = user('vid5@gmail.com', 50);
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/silentsile1' }, { targetLang: 'Vietnamese', voice: 'ai' });
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    const view = V.jobView(row);
    assert.strictEqual(view.cues.length, 0);
    assert.ok(view.job.parts[0].video && view.job.parts[0].audio);
  } finally { process.env.FAKE_YT_DURATION = '20'; }
});

test('worker: YouTube có phụ đề người làm → dùng luôn, không tính tiền chép lời', media, async () => {
  process.env.FAKE_YT_DURATION = '20';
  process.env.FAKE_YT_SUBS = '1';
  try {
    const u = user('vid4@gmail.com', 50);
    const r = await V.createVideoJob(u, { kind: 'youtube', url: 'https://www.youtube.com/watch?v=capcapcap01' }, { targetLang: 'Vietnamese', sourceLang: 'en', voice: 'browser' });
    await W.runVideoJob(claim(r.jobId), { log: quiet });
    const row = V.getVideoJob(r.jobId);
    assert.strictEqual(row.status, 'done', row.error);
    const view = V.jobView(row);
    assert.strictEqual(view.job.used_captions, true);
    assert.ok(view.cues[0].text.startsWith('Hello caption 1'));
    assert.match(view.cues[0].translated, /^\[vi\] Xin chào caption 1/);
    assert.doesNotMatch(getDb().prepare('SELECT note FROM ledger WHERE ref = ?').get(`video:${r.jobId}:0`).note, /chép lời/);
  } finally { delete process.env.FAKE_YT_SUBS; }
});

test('YouTube riêng tư → lỗi tiếng Việt gợi ý tải file lên; huỷ trước khi chạy không tính tiền', media, async () => {
  const u = user('vid5@gmail.com', 50);
  await assert.rejects(V.createVideoJob(u, { kind: 'youtube', url: 'https://youtu.be/private1234' }, { targetLang: 'Vietnamese' }),
    /riêng tư.*tải file video lên/);
  const r = await V.createVideoJob(u, upload(makeAudio('c.m4a', 20)), { targetLang: 'Vietnamese' });
  getDb().prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(r.jobId);
  await W.runVideoJob(claim(r.jobId), { log: quiet });
  const row = V.getVideoJob(r.jobId);
  assert.strictEqual(row.status, 'cancelled');
  assert.strictEqual(V.jobView(row).job.status, 'canceled');
  assert.strictEqual(row.cost_micro, 0);
  assert.strictEqual(billing.getUserByEmail('vid5@gmail.com').balance_micro, 50e6);
  assert.ok(!fs.existsSync(path.join(jobDir(r.jobId), 'source.m4a')));
});

test('hạn mức 10 việc đang chờ dùng chung với tài liệu; dọn quá hạn xoá phụ đề video', media, async () => {
  const u = user('vid6@gmail.com', 50);
  const d = getDb();
  for (let i = 0; i < 10; i++) {
    d.prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m)
      VALUES (?, 'pdf', 'google/x', 'Vietnamese', 1, 1)`).run(u.id);
  }
  await assert.rejects(V.createVideoJob(u, upload(makeAudio('d.m4a', 5)), { targetLang: 'Vietnamese' }), (e) => e.status === 429);
  d.prepare("UPDATE jobs SET status = 'done' WHERE user_id = ?").run(u.id);
  const r = await V.createVideoJob(u, upload(makeAudio('d.m4a', 15)), { targetLang: 'Vietnamese' });
  await W.runVideoJob(claim(r.jobId), { log: quiet });
  assert.ok(V.jobView(V.getVideoJob(r.jobId)).cues.length > 0);
  // Video có hạn riêng (mặc định 2 giờ), ngắn hơn tài liệu (24 giờ).
  d.prepare("UPDATE jobs SET finished_at = datetime('now', '-3 hours') WHERE user_id = ?").run(u.id);
  retention.sweep();
  assert.strictEqual(d.prepare('SELECT cues_json FROM video_parts WHERE job_id = ?').get(r.jobId).cues_json, null);
  assert.strictEqual(d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND kind = 'pdf' AND content_purged_at IS NOT NULL").get(u.id).n, 0);
  assert.deepStrictEqual(V.listVideos(u.id, { size: 10, offset: 0 }).jobs.map(j => j.id), [r.jobId]);
});

test('dọn: phần xong quá hạn mà chưa lưu thì xoá ngay cả khi video còn chạy; phần mới giữ lại', () => {
  const u = user('vid14@gmail.com', 5);
  const d = getDb();
  const jobId = Number(d.prepare(`INSERT INTO jobs(user_id, kind, file_name, model_id, target_lang, source_lang, mode, template_id,
    input_price_per_m, output_price_per_m, units_total, estimate_micro, status) VALUES (?, 'video', 'x', 'm', 'Vietnamese', 'auto', 'subtitle', 'default', 1, 1, 0, 0, 'running')`).run(u.id).lastInsertRowid);
  d.prepare(`INSERT INTO video_jobs(job_id, source_kind, title, has_video, voice, ai_voice, duration_sec, part_seconds, used_captions, text_model, prices_json)
    VALUES (?, 'youtube', 'x', 1, 'ai', 'Kore', 900, 300, 0, 'm', '{}')`).run(jobId);
  d.prepare(`INSERT INTO video_parts(job_id, n, start_sec, end_sec, status, cues_json, has_audio, done_at) VALUES
    (?, 0, 0, 300, 'done', '[]', 1, datetime('now', '-3 hours')), (?, 1, 300, 600, 'done', '[]', 1, datetime('now')), (?, 2, 600, 900, 'running', NULL, 0, NULL)`).run(jobId, jobId, jobId);
  fs.mkdirSync(path.dirname(V.partPath(jobId, 0, 'audio')), { recursive: true });
  for (const n of [0, 1]) fs.writeFileSync(V.partPath(jobId, n, 'audio'), 'x');
  retention.sweep();
  const parts = V.partsOf(jobId);
  assert.ok(parts[0].acked_at && parts[0].cues_json === null && !fs.existsSync(V.partPath(jobId, 0, 'audio')));
  assert.ok(!parts[1].acked_at && parts[1].cues_json === '[]' && fs.existsSync(V.partPath(jobId, 1, 'audio')));
});

test('bảo mật: manifest DASH đổi đuôi .mp4 không mở được file khác trên máy chủ', media, async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'dash-'));
  // File "của khách khác" và manifest trỏ tới nó: ffmpeg không có danh sách định dạng thì đọc được.
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-c:a', 'aac', '-f', 'dash', path.join(dir, 'm.mpd')]);
  const evil = path.join(dir, 'evil.mp4');
  fs.copyFileSync(path.join(dir, 'm.mpd'), evil);
  execFileSync('ffprobe', ['-v', 'error', evil]); // bản thân file là manifest hợp lệ
  assert.strictEqual(await V.probeMedia(evil), null);
  await assert.rejects(V.createVideoJob(user('vid-evil@gmail.com'), upload(evil), { targetLang: 'Vietnamese' }), /không có tiếng hoặc bị hỏng/);
  for (const a of ['ok.m4a', 'ok.mp3', 'ok.wav', 'ok.ogg', 'ok.flac', 'ok.aac', 'ok.opus', 'ok.mkv', 'ok.webm', 'ok.avi', 'ok.mov']) {
    const f = path.join(scratch, a);
    const codec = /webm|ogg|opus/.test(a) ? ['-c:a', 'libopus'] : [];
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=300:d=2', ...codec, f]);
    assert.ok((await V.probeMedia(f))?.hasAudio, a);
  }
});

test('dịch phụ đề: phản hồi bị cắt thì dòng cuối dịch lại, không giữ câu đứt', async () => {
  const real = globalThis.fetch;
  const replies = [['1. Xin chào\n2. Hôm nay tr', 'length'], ['1. Hôm nay trời đẹp', 'stop']];
  let calls = 0;
  globalThis.fetch = async () => {
    const [content, finish_reason] = replies[calls++];
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
  };
  try {
    const cues = [{ text: 'Hello' }, { text: 'Nice day' }];
    const u = await W.translateCues(cues, { model: 'google/x', sourceLang: 'en', targetLang: 'Vietnamese' });
    assert.deepStrictEqual(cues.map(c => c.translated), ['Xin chào', 'Hôm nay trời đẹp']);
    assert.strictEqual(u.fallback, 0);
    assert.strictEqual(calls, 2);
  } finally { globalThis.fetch = real; }
});

test('worker: database lỗi lúc ghi trạng thái cuối thì thử lại, job không kẹt "đang chạy"', media, async () => {
  const u = user('vid-finish@gmail.com', 50);
  const r = await V.createVideoJob(u, upload(makeAudio('fin.m4a', 10)), { targetLang: 'Vietnamese', sourceLang: 'en' });
  const job = claim(r.jobId);
  const d = getDb();
  // Lần ghi trạng thái cuối đầu tiên bị từ chối, sau 200 ms thì được.
  d.exec("CREATE TRIGGER tq_busy BEFORE UPDATE OF status ON jobs WHEN NEW.status = 'done' BEGIN SELECT RAISE(ABORT, 'database is locked'); END");
  const t = setInterval(() => {
    if (d.prepare("SELECT 1 FROM video_parts WHERE job_id = ? AND status = 'done'").get(r.jobId)) {
      clearInterval(t);
      setTimeout(() => d.exec('DROP TRIGGER tq_busy'), 200);
    }
  }, 20);
  await W.runVideoJob(job, { log: quiet });
  assert.strictEqual(V.getVideoJob(r.jobId).status, 'done');
});

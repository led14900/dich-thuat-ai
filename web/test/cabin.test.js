const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: sleep, setImmediate: yieldIO } = require('node:timers/promises');

const root = '/tmp/cabin-a-data';
fs.mkdirSync(root, { recursive: true });
const tmp = fs.mkdtempSync(path.join(root, 'test-'));
let port = 0; // cổng do hệ điều hành cấp, đặt lại trong beforeEach
Object.assign(process.env, {
  DATA_DIR: tmp, DEV_LOGIN: '1', NEXTAUTH_SECRET: 'x', NEXTAUTH_URL: 'http://localhost',
  AI_API_KEY: 'mock-only', AI_BASE_URL: 'http://127.0.0.1:1/v1',
});

const { mockLive, MODEL, TRANSCRIBE } = require('./mock-live-upstream');
const { client, cookie, START, AUDIO } = require('./cabin-client');
const { createRelay } = require('../server/cabin/relay');
const { liveModels, quote, quoteTab } = require('../server/cabin/live-models');
const { cabinSettings, updateSettings } = require('../server/cabin/settings');
const { activeSessions, stopSession, history } = require('../server/cabin/sessions');
const { account, prepay, settle, closeOrphans } = require('../server/cabin/billing');
const { makeSetup, transcripts } = require('../server/cabin/frames');
const { content, tokens } = require('../server/cabin/translator');
const { subtitles, stable, pieces, FAILED_TEXT } = require('../server/cabin/subtitles');
const { CABIN_MAX_AUDIO_FRAME_B64 } = require('../server/cabin/protocol');
const { getDb, setSetting, DEFAULT_SETTINGS } = require('../server/db');
const { upsertUserOnLogin, adminAdjust } = require('../server/billing');
const { ledgerHistory } = require('../server/paging');

const PRICE = 36800;
// Chép lời 0,0065 USD/phút + 16.000 token vào và 3.000 token ra của model chữ (0,3 / 2,5 USD mỗi triệu).
const TAB_PRICE = 18800;
const TEXT_MODEL = 'google/gemini-3.5-flash-lite';
let mock, relay, server, clock, user, auth, seq = 0;

// Chỉ tiến đồng hồ của relay, vẫn dùng TCP, JWT, SQLite và thời gian của ws thật.
function fakeClock() {
  let now = 0;
  const timers = new Set();
  return {
    now: () => now,
    setTimeout(fn, delay) {
      const t = { fn, at: now + delay };
      timers.add(t);
      return t;
    },
    clearTimeout: t => timers.delete(t),
    pending: delay => [...timers].some(t => t.at - now === delay),
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const first = [...timers].sort((a, b) => a.at - b.at)[0];
        if (!first || first.at > until) break;
        now = first.at;
        timers.delete(first);
        first.fn();
        await yieldIO();
      }
      now = until;
    },
  };
}

async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await sleep(5);
  }
  assert.fail(`Quá hạn: ${check}`);
}

before(async () => {
  mock = await mockLive();
  process.env.CABIN_UPSTREAM_URL = mock.url;
  process.env.AI_BASE_URL = mock.url.replace(/^ws/, 'http').replace(/\/live$/, '');
});

beforeEach(async () => {
  clock = fakeClock();
  relay = createRelay({ clock });
  server = http.createServer().on('upgrade', relay.upgrade);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
  process.env.NEXTAUTH_URL = `http://localhost:${port}`;
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (key.startsWith('cabin_')) setSetting(key, value);
  }
  user = upsertUserOnLogin({ email: `user-${++seq}@example.org` });
  auth = await cookie(user.email);
  Object.assign(mock, {
    setups: [], connections: [], pauseSetup: false, rejectSetup: false, modelsError: false, overlapping: false,
    ignorePing: false, rejectField: null,
    chats: [], chatStatus: 200, chatHold: null, chatReply: null, chatUsage: null, chatError: null,
  });
});

afterEach(async () => {
  await relay.shutdown();
  await new Promise(resolve => server.close(resolve));
  await until(() => mock.connections.every(conn => conn.ws.readyState === 3));
});

after(async () => {
  await mock.close();
  getDb().close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function open(extra) {
  const c = await client(port, auth);
  c.send({ ...START, ...extra });
  c.ready = await c.next('ready');
  c.id = c.ready.session_id;
  return c;
}

async function error(c, code) {
  assert.equal((await c.next('error')).code, code);
  const ended = await c.next('ended');
  assert.equal(ended.reason, code);
  assert.equal(await c.closed, code === 'unauthorized' ? 1008 : 1000);
  return ended;
}

function ledger(id) {
  return getDb().prepare('SELECT kind, ref, amount_micro FROM ledger WHERE ref LIKE ? ORDER BY id')
    .all(`cabin:${id}:%`).map(r => ({ ...r }));
}

function setBalance(micro) {
  adminAdjust(user.id, micro - user.balance_micro, 'Kiểm thử', 'test');
}

test('Cabin: từ chối khi chưa có giá, cache 10 phút và dùng giá cũ lúc GET lỗi', async t => {
  const isolated = await mockLive();
  process.env.CABIN_UPSTREAM_URL = isolated.url;
  t.after(async () => {
    process.env.CABIN_UPSTREAM_URL = mock.url;
    await isolated.close();
  });
  isolated.modelsError = true;
  const c = await client(port, auth);
  c.send(START);
  await error(c, 'upstream');
  assert.equal(isolated.setups.length, 0);
  isolated.modelsError = false;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const [a, b] = await Promise.all([liveModels(), liveModels()]);
  assert.equal(a, b);
  assert.equal(isolated.requests, 2);
  now += 599999;
  assert.equal(await liveModels(), a);
  assert.equal(isolated.requests, 2);
  isolated.modelsError = true;
  now += 2;
  assert.equal(await liveModels(), a);
  assert.equal(isolated.requests, 3);
});

test('Cabin: phiên đủ tiền, dựng setup an toàn, chỉ chuyển đúng audio và media_end', async () => {
  const c = await open({
    voice: 'Puck', echo: true, tools: [1], language_code: 'fr', model: 'sai', session_token: 'sai',
    setup: {}, glossary: 'bỏ qua', system_instruction: 'bỏ qua',
  });
  assert.equal(c.ready.balance_micro, user.balance_micro - PRICE);
  assert.equal(c.ready.credit_micro_per_min, PRICE);
  assert.equal(mock.connections[0].authorized, true);
  assert.deepEqual(mock.setups[0], {
    type: 'setup', model: MODEL, input_modalities: ['audio'], output_modalities: ['audio'],
    system_instruction: mock.setups[0].system_instruction,
    automatic_activity_detection: { silence_duration_ms: 600 },
    session_resumption: true, language_code: 'en-US', thinking_level: 'minimal', voice: 'Puck',
    context_window_compression: { trigger_tokens: 104857, target_tokens: 52428 },
  });
  assert.match(mock.setups[0].system_instruction, /consecutive interpreter.*into English/);
  assert.match(mock.setups[0].system_instruction, /repeat the sentence/);
  assert.doesNotMatch(mock.setups[0].system_instruction, /bỏ qua/);
  c.send({ ...AUDIO, mime_type: 'sai', field: true });
  c.send({ type: 'media_end', field: true });
  const conn = mock.connections[0];
  await until(() => conn.frames.length >= 3);
  assert.deepEqual(conn.frames.slice(1), [{ ...AUDIO, mime_type: 'audio/pcm;rate=16000' }, { type: 'media_end' }]);
  conn.send({ type: 'media', data: 'AQI=', session_token: 'ẩn' });
  conn.send({ type: 'interrupted' });
  assert.deepEqual(await c.next('audio'), { type: 'audio', data: 'AQI=' });
  assert.deepEqual(await c.next('interrupted'), { type: 'interrupted' });
  c.send({ type: 'stop' });
  assert.equal((await c.next('ended')).reason, 'user');
  assert.equal(await c.closed, 1000);
  await until(() => conn.frames.at(-1).type === 'close');
});

test('Cabin: chưa đủ một phút thì không mở upstream', async () => {
  setBalance(PRICE - 1);
  const c = await client(port, auth);
  c.send(START);
  assert.equal((await error(c, 'insufficient_credit')).charged_micro, 0);
  assert.equal(mock.setups.length, 0);
  assert.equal(account(user.id).balance_micro, PRICE - 1);
});

test('Cabin: số dư đang giữ cho việc chờ thì không mở phiên', async () => {
  const id = Number(getDb().prepare(`INSERT INTO jobs(user_id, kind, model_id, target_lang, input_price_per_m, output_price_per_m, status, estimate_micro, cost_micro)
    VALUES (?, 'text', 'm', 'Vietnamese', 1, 1, 'queued', ?, 5)`).run(user.id, account(user.id).balance_micro + 5).lastInsertRowid);
  const c = await client(port, auth);
  c.send(START);
  const e = await c.next('error');
  assert.equal(e.code, 'insufficient_credit');
  assert.match(e.message, /đang giữ/);
  assert.equal((await c.next('ended')).charged_micro, 0);
  assert.equal(mock.setups.length, 0);
  getDb().prepare('DELETE FROM jobs WHERE id = ?').run(id);
});

test('Cabin: chưa thu trước setup_complete, kiểm lại số dư trong transaction', async () => {
  mock.pauseSetup = true;
  const c = await client(port, auth);
  c.send(START);
  await until(() => mock.setups.length);
  assert.equal(account(user.id).balance_micro, user.balance_micro);
  setBalance(0);
  mock.connections[0].send({ type: 'setup_complete' });
  assert.equal((await error(c, 'insufficient_credit')).balance_micro, 0);
  assert.equal(account(user.id).balance_micro, 0);
});

test('Cabin: trừ mỗi phút đúng một lần, giá chốt, 61 giây tính 70 giây; chốt lặp không hoàn trùng', async () => {
  const c = await open();
  mock.connections[0].send({ type: 'setup_complete' });
  setSetting('cabin_markup', 2);
  await clock.advance(59999);
  assert.equal(ledger(c.id).length, 1);
  await clock.advance(1);
  const second = await c.next('billing', b => b.seconds === 60);
  assert.equal(second.charged_micro, PRICE * 2);
  await clock.advance(1000);
  c.send({ type: 'stop' });
  const bill = await c.next('ended');
  assert.equal(bill.seconds, 61);
  assert.equal(bill.charged_micro, 42933);
  assert.equal(bill.balance_micro, user.balance_micro - 42933);
  assert.equal(settle(c.id, 100, 'disconnect').charged_micro, 42933);
  assert.deepEqual(ledger(c.id), [
    { kind: 'cabin', ref: `cabin:${c.id}:1`, amount_micro: -PRICE },
    { kind: 'cabin', ref: `cabin:${c.id}:2`, amount_micro: -PRICE },
    { kind: 'refund', ref: `cabin:${c.id}:refund`, amount_micro: 30667 },
  ]);
  const page = { page: 1, size: 1, offset: 0 };
  assert.equal(history(page, user.id).rows[0].end_reason, 'user');
  assert.equal(history(page, user.id + 1).total, 0);
  // Lịch sử credit: 2 phút trả trước + 1 khoản hoàn của phiên gộp thành 1 dòng.
  const credits = ledgerHistory(getDb(), user.id, { size: 100, offset: 0 });
  const rows = credits.rows.filter(r => r.kind === 'cabin' || String(r.note).includes('Cabin'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount_micro, -42933);
  assert.match(rows[0].note, /^Thời lượng 1 phút 1 giây · dịch sang tiếng /);
  assert.equal(credits.total, credits.rows.length);
});

test('Cabin: báo trước 60 giây rồi dừng đúng lúc hết credit', async () => {
  setBalance(PRICE);
  const c = await open();
  assert.equal((await c.next('low_balance')).minutes_left, 1);
  await clock.advance(59999);
  assert.equal(activeSessions().length, 1);
  await clock.advance(1);
  const bill = await error(c, 'insufficient_credit');
  assert.equal(bill.seconds, 60);
  assert.equal(bill.charged_micro, PRICE);
  assert.equal(bill.balance_micro, 0);
  assert.equal(ledger(c.id).length, 1);
});

test('Cabin: lời gốc cộng dồn chờ tới khi bản dịch bắt đầu thì chốt cùng số cặp', async () => {
  const c = await open();
  const { send } = mock.connections[0];
  for (const text of ['Xin', 'Xin chào']) send({ type: 'input_transcription', transcription: { text } });
  send({ type: 'input_transcription', transcription: { finished: true } });
  send({ type: 'input_transcription', transcription: { text: 'các bạn.' } });
  send({ type: 'output_transcription', transcription: { text: 'Hello', finished: true } });
  for (const text of ['Hôm', 'Hôm nay']) send({ type: 'input_transcription', transcription: { text } });
  send({ type: 'output_transcription', transcription: { text: 'everyone.', finished: true } });
  for (const [seg, text, final] of [
    [1, 'Xin', false], [1, 'Xin chào', false], [1, 'Xin chào các bạn.', false], [1, 'Xin chào các bạn.', true],
    [2, 'Hôm', false], [2, 'Hôm nay', false],
  ]) {
    assert.deepEqual(await c.next('source'), { type: 'source', seg, text, final });
  }
  assert.deepEqual(await c.next('translated'), { type: 'translated', seg: 1, text: 'Hello', final: false });
  assert.deepEqual(await c.next('translated'), { type: 'translated', seg: 1, text: 'Hello everyone.', final: true });
  c.send({ type: 'stop' });
  assert.deepEqual(await c.next('source', m => m.final), { type: 'source', seg: 2, text: 'Hôm nay', final: true });
});

test('Cabin: lời dịch nhiều mẩu ngắn gộp thành câu, turn_complete chốt phần còn lại', async () => {
  const c = await open();
  const { send } = mock.connections[0];
  send({ type: 'output_transcription', transcription: { text: 'riverine lifestyle,', finished: true } });
  send({ type: 'output_transcription', transcription: { text: 'never', finished: true } });
  send({ type: 'output_transcription', transcription: { text: 'organization.', finished: true } });
  send({ type: 'input_transcription', transcription: { text: 'Ngày' } });
  send({ type: 'output_transcription', transcription: { text: 'Good' } });
  send({ type: 'output_transcription', transcription: { text: ' morning' } });
  send({ type: 'turn_complete' });
  for (const [seg, text, final] of [
    [1, 'riverine lifestyle,', false], [1, 'riverine lifestyle, never', false],
    [1, 'riverine lifestyle, never organization.', true], [2, 'Good', false], [2, 'Good morning', false], [2, 'Good morning', true],
  ]) {
    assert.deepEqual(await c.next('translated'), { type: 'translated', seg, text, final });
  }
  assert.deepEqual(await c.next('source', m => m.final), { type: 'source', seg: 2, text: 'Ngày', final: true });
});

test('Cabin: go_away, chờ socket đóng, token mới nhất, đệm 5 giây và không tính lại phút đầu', async () => {
  const c = await open();
  const first = mock.connections[0];
  first.send({ type: 'session_resumption', session_token: 'last', resumable: true });
  first.send({ type: 'go_away', time_left: '2s' });
  await c.next('reconnecting');
  await until(() => first.ws.readyState === 3);
  assert.equal(first.frames.at(-1).type, 'close');
  // 6 khung, mỗi khung 1 giây; chỉ được giữ 5 khung cuối.
  for (let i = 1; i <= 6; i++) c.send({ type: 'audio', data: Buffer.alloc(32000, i).toString('base64') });
  c.send({ type: 'ping' });
  await c.next('pong');
  await clock.advance(999);
  assert.equal(mock.connections.length, 1);
  await clock.advance(1);
  await c.next('resumed');
  const second = mock.connections[1];
  await until(() => second.frames.length === 6);
  assert.equal(mock.overlapping, false);
  assert.deepEqual(mock.setups[1], { ...mock.setups[0], session_token: 'last' });
  assert.deepEqual(second.frames.slice(1).map(m => Buffer.from(m.data, 'base64')[0]), [2, 3, 4, 5, 6]);
  assert.equal(ledger(c.id).length, 1);
  await clock.advance(59000);
  assert.equal(ledger(c.id).length, 2);
  assert.equal(c.frames.some(m => m.type === 'ready'), false);
});

test('Cabin: error rồi đóng 1011, nối lại 3 lần cách 1/2/4 giây rồi dừng upstream', async () => {
  const c = await open();
  mock.rejectSetup = true;
  const first = mock.connections[0];
  first.send({ type: 'error', error: 'Chi tiết phía ProxyAI', code: 'upstream_error' });
  first.ws.close(1011);
  await c.next('reconnecting');
  for (const [i, delay] of [1000, 2000, 4000].entries()) {
    // Phân biệt timer nối lại với timer billing mỗi giây.
    if (i) await until(() => clock.pending(delay));
    await clock.advance(delay - 1);
    assert.equal(mock.setups.length, i + 1);
    await clock.advance(1);
    await until(() => mock.setups.length === i + 2);
    assert.equal(mock.setups.at(-1).session_token, 'token-mock');
  }
  const failure = await c.next('error');
  assert.equal(failure.code, 'upstream');
  assert.doesNotMatch(failure.message, /ProxyAI/);
  const bill = await c.next('ended');
  assert.equal(bill.reason, 'upstream');
  assert.equal(bill.seconds, 7);
  assert.equal(mock.setups.length, 4);
  assert.equal(mock.overlapping, false);
});

test('Cabin: ping cả hai phía mỗi 25 giây, mất pong upstream thì dừng và hoàn', async () => {
  mock.ignorePing = true;
  const c = await open();
  const upstreamPing = once(mock.connections[0].ws, 'ping');
  const clientPing = once(c.ws, 'ping');
  await clock.advance(25000);
  await Promise.all([upstreamPing, clientPing]);
  await clock.advance(25000);
  const bill = await error(c, 'upstream');
  assert.equal(bill.seconds, 50);
  assert.equal(bill.charged_micro, 30667);
});

test('Cabin: gặp lỗi xác thực 1008 khi đang nối lại, không thử lại hay chuyển thông tin lỗi', async () => {
  const c = await open();
  mock.pauseSetup = true;
  mock.connections[0].ws.close(1011);
  await c.next('reconnecting');
  await clock.advance(1000);
  await until(() => mock.setups.length === 2);
  const second = mock.connections[1];
  second.send({ type: 'error', code: 'invalid_api_key', error: 'Chi tiết nhạy cảm' });
  second.ws.close(1008);
  const err = await c.next('error');
  assert.equal(err.code, 'upstream');
  assert.doesNotMatch(err.message, /nhạy cảm/);
  assert.equal((await c.next('ended')).reason, 'upstream');
  await clock.advance(10000);
  assert.equal(mock.setups.length, 2);
});

test('Cabin: nối lại bằng token báo phiên cũ còn mở thì mở phiên mới không token', async () => {
  const c = await open();
  mock.pauseSetup = true;
  mock.connections[0].ws.close(1011);
  await c.next('reconnecting');
  await clock.advance(1000);
  await until(() => mock.setups.length === 2);
  assert.equal(mock.setups[1].session_token, 'token-mock');
  mock.connections[1].send({ type: 'error', code: 'invalid_request', error: 'session is already connected' });
  mock.connections[1].ws.close(1008);
  mock.pauseSetup = false;
  await until(() => clock.pending(2000));
  await clock.advance(2000);
  await until(() => mock.setups.length === 3);
  assert.equal('session_token' in mock.setups[2], false);
  await c.next('resumed');
});

test('Cabin: hết phút đã trả trong lúc nối lại, huỷ lần mở tiếp theo', async () => {
  setBalance(PRICE);
  const c = await open();
  await clock.advance(59500);
  mock.connections[0].ws.close(1011);
  await c.next('reconnecting');
  c.send(AUDIO);
  c.send({ type: 'ping' });
  await c.next('pong');
  await clock.advance(500);
  const bill = await error(c, 'insufficient_credit');
  assert.equal(bill.seconds, 60);
  assert.equal(bill.charged_micro, PRICE);
  await clock.advance(1000);
  assert.equal(mock.setups.length, 1);
  assert.equal(ledger(c.id).length, 1);
});

test('Cabin: bỏ qua tình trạng nối lại nếu người dùng dừng trong lúc chờ', async () => {
  const c = await open();
  mock.connections[0].ws.close(1011);
  await c.next('reconnecting');
  c.send({ type: 'stop' });
  assert.equal((await c.next('ended')).reason, 'user');
  await clock.advance(10000);
  assert.equal(mock.setups.length, 1);
});

test('Cabin: origin sai, thiếu cookie, cookie hỏng, user không tồn tại hoặc bị khoá → 1008', async () => {
  await error(await client(port, auth, `${process.env.NEXTAUTH_URL}.invalid`), 'unauthorized');
  await error(await client(port), 'unauthorized');
  await error(await client(port, 'next-auth.session-token=bad'), 'unauthorized');
  await error(await client(port, await cookie('missing@example.org')), 'unauthorized');
  getDb().prepare('UPDATE users SET is_blocked = 1 WHERE id = ?').run(user.id);
  await error(await client(port, auth), 'unauthorized');
  assert.equal(mock.setups.length, 0);
});

test('Cabin: origin HTTPS dùng cookie __Secure- của NextAuth, kể cả khi chia phần', async t => {
  const original = process.env.NEXTAUTH_URL;
  process.env.NEXTAUTH_URL = 'https://dich.example.org';
  t.after(() => { process.env.NEXTAUTH_URL = original; });
  const name = '__Secure-next-auth.session-token';
  const token = auth.slice(auth.indexOf('=') + 1);
  await error(await client(port, auth), 'unauthorized');
  await error(await client(port, `__Secure-${auth}`, 'http://localhost:3100'), 'unauthorized');
  for (const header of [`__Secure-${auth}`, `${name}.1=${token.slice(60)}; ${name}.0=${token.slice(0, 60)}`]) {
    const c = await client(port, header);
    c.send(START);
    assert.equal((await c.next('ready')).credit_micro_per_min, PRICE);
    c.send({ type: 'stop' });
    assert.equal((await c.next('ended')).reason, 'user');
    assert.equal(await c.closed, 1000);
  }
});

test('Cabin: không có start trong 10 giây, ping không gia hạn', async () => {
  const c = await client(port, auth);
  c.send({ type: 'ping' });
  await c.next('pong');
  await clock.advance(10000);
  await error(c, 'invalid');
});

test('Cabin: sai phiên bản, nguồn, mode, ngôn ngữ, voice, echo, khung lạ hoặc audio trước ready', async () => {
  for (const fields of [
    { v: '1' }, { source: 'file' }, { mode: 'conversation' }, { target_lang: 'xyz' },
    { target_lang: 'fr' }, { voice: 'Unknown' }, { echo: 'true' }, { type: 'setup' }, AUDIO,
  ]) {
    const c = await client(port, auth);
    c.send({ ...START, ...fields });
    await error(c, 'invalid');
  }
  assert.equal(mock.setups.length, 0);
});

test('Cabin: từ chối PCM sai, quá giới hạn base64 và chặn maxPayload ở tầng ws', async () => {
  for (const data of ['?!!!', 'AA==', 'A'.repeat(CABIN_MAX_AUDIO_FRAME_B64 + 4)]) {
    const c = await open();
    c.send({ type: 'audio', data });
    await error(c, 'invalid');
    assert.equal(mock.connections.at(-1).frames.some(m => m.type === 'audio'), false);
  }
  const c = await open();
  c.ws.send('a'.repeat(CABIN_MAX_AUDIO_FRAME_B64 + 2048));
  assert.equal(await c.closed, 1009);
  const row = getDb().prepare('SELECT end_reason FROM cabin_sessions WHERE id = ?').get(c.id);
  assert.equal(row.end_reason, 'invalid');
});

test('Cabin: tối đa 50 khung trong một giây kể cả ping', async () => {
  const c = await client(port, auth);
  for (let i = 0; i < 51; i++) c.send({ type: 'ping' });
  await error(c, 'invalid');
  assert.equal(c.frames.filter(m => m.type === 'pong').length, 50);
});

test('Cabin: đếm cả phiên chờ setup, giới hạn riêng từng user và toàn hệ thống', async () => {
  mock.pauseSetup = true;
  const first = await client(port, auth);
  first.send(START);
  await until(() => mock.setups.length === 1);
  const second = await client(port, auth);
  second.send(START);
  await error(second, 'busy');
  setSetting('cabin_max_sessions', 1);
  const other = upsertUserOnLogin({ email: 'other@example.org' });
  const third = await client(port, await cookie(other.email));
  third.send(START);
  await error(third, 'busy');
  assert.equal(mock.setups.length, 1);
  mock.connections[0].send({ type: 'setup_complete' });
  const { session_id: id } = await first.next('ready');
  assert.equal(stopSession(id), true);
  await error(first, 'admin_ended');
  assert.equal(stopSession(id), false);
  assert.equal(activeSessions().length, 0);
});

test('Cabin: upstream gửi JSON hỏng chỉ kết thúc phiên tương ứng', async () => {
  setSetting('cabin_max_sessions_per_user', 2);
  const first = await open();
  const second = await open();
  mock.connections[0].ws.send('{');
  await error(first, 'upstream');
  assert.deepEqual(activeSessions().map(s => s.id), [second.id]);
  second.send(AUDIO);
  await until(() => mock.connections[1].frames.at(-1).type === 'audio');
  mock.connections[1].send({ type: 'output_transcription', transcription: { text: 'OK', finished: true } });
  assert.equal((await second.next('translated')).text, 'OK');
  second.send({ type: 'stop' });
  assert.equal((await second.next('ended')).reason, 'user');
  assert.equal(ledger(first.id).length, 2);
  assert.equal(ledger(second.id).length, 2);
});

test('Cabin: idle kể từ audio cuối và làm tròn khối 10 giây', async () => {
  setSetting('cabin_idle_seconds', 10);
  const c = await open();
  await clock.advance(1);
  c.send(AUDIO);
  await until(() => mock.connections[0].frames.length === 2);
  await clock.advance(9999);
  assert.equal(activeSessions()[0].seconds, 10);
  await clock.advance(1);
  const bill = await error(c, 'idle');
  assert.equal(bill.seconds, 11);
  assert.equal(bill.charged_micro, 12267);
});

test('Cabin: dừng đúng thời lượng tối đa, không trừ phút dư', async () => {
  setSetting('cabin_max_minutes', 1);
  const c = await open();
  assert.equal(c.ready.max_minutes, 1);
  await clock.advance(60000);
  const bill = await error(c, 'too_long');
  assert.equal(bill.seconds, 60);
  assert.equal(ledger(c.id).length, 1);
});

test('Cabin: cài đặt chỉ nhận khoá hợp lệ, model dịch có giá và tắt được tính năng', async () => {
  const before = cabinSettings();
  for (const invalid of [
    { signup_bonus_micro: 42 }, { cabin_markup: 0 }, { cabin_idle_seconds: -1 },
    { cabin_enabled: 'on' }, { cabin_max_sessions: 0 }, { cabin_max_sessions_per_user: 1.2 },
    { cabin_max_minutes: 61 }, { cabin_model: 'google/not-available' },
  ]) {
    assert.ok(await updateSettings({ cabin_idle_seconds: 1, ...invalid }));
    assert.deepEqual(cabinSettings(), before);
  }
  assert.equal(await updateSettings({ cabin_markup: 1.5 }), null);
  const offer = quote([{ id: MODEL, kind: 'conversation', usd_per_minute: 0.0368 }], cabinSettings());
  assert.equal(offer.credit_micro_per_min, 55200);
  const [compressed, plain] = makeSetup({ ...START, voice: 'Puck', target_lang: 'lo' }, MODEL, offer);
  assert.equal('voice' in plain, false);
  assert.deepEqual(compressed, { ...plain, context_window_compression: { trigger_tokens: 104857, target_tokens: 52428 } });
  // Model không có thinking_levels (gemini-3.8-live) và ngôn ngữ Live không nhận language_code.
  assert.equal('thinking_level' in plain, false);
  assert.equal('language_code' in plain, false);
  assert.match(plain.system_instruction, /into Lao.*stay silent/);
  const [, tab] = makeSetup({ ...START, source: 'tab' }, MODEL, offer);
  assert.equal(tab.activity_handling, 'NO_INTERRUPTION');
  assert.deepEqual(tab.automatic_activity_detection, { silence_duration_ms: 300, end_of_speech_sensitivity: 1 });
  assert.match(tab.system_instruction, /simultaneous interpreter/);
  const [, duplex] = makeSetup({ ...START, source: 'tab' }, 'google/gemini-live-duplex-1', offer);
  assert.equal('automatic_activity_detection' in duplex, false);
  assert.equal('activity_handling' in duplex, false);
  assert.equal('activity_handling' in plain, false);
  assert.equal(quote([{ id: MODEL, kind: 'conversation' }], before), null);
  assert.equal(quote([{ id: MODEL, kind: 'translate', usd_per_minute: 1 }], before), null);
  assert.equal(quote([{ id: MODEL, kind: 'transcribe', usd_per_minute: 1 }], before), null);
  assert.equal(await updateSettings({ cabin_enabled: false }), null);
  const c = await client(port, auth);
  c.send(START);
  await error(c, 'disabled');
  assert.equal(mock.setups.length, 0);
});

test('Cabin: mất kết nối client hoàn tiền và không giữ chỗ', async () => {
  const c = await open();
  await clock.advance(10000);
  c.ws.terminate();
  await until(() => !activeSessions().length);
  assert.equal(ledger(c.id).at(-1).amount_micro, 30667);
  assert.equal(history({ page: 1, size: 1, offset: 0 }, user.id).rows[0].end_reason, 'disconnect');
});

test('Cabin: dọn phiên treo hoàn phần phút chưa dùng, không hoàn hai lần', () => {
  const info = { ...START, userId: user.id, id: require('node:crypto').randomUUID(), price: PRICE, model: MODEL };
  prepay(info, 1);
  assert.throws(() => prepay(info, 1));
  closeOrphans();
  closeOrphans();
  // Chưa có mốc nào được lưu: khách được tính tối đa 10 giây (một khoảng ghi mốc), còn lại hoàn.
  const used = Math.round(PRICE / 6);
  assert.equal(ledger(info.id).length, 2);
  assert.equal(ledger(info.id).at(-1).amount_micro, PRICE - used);
  assert.equal(account(user.id).balance_micro, user.balance_micro - used);
  assert.equal(activeSessions().length, 0);
  assert.equal(settle(info.id, 0, 'user').charged_micro, used);
  // Phiên còn mở khi máy chủ khởi động lại: ghi rõ lý do, không lẫn với mất kết nối (A36).
  assert.equal(history({ page: 1, size: 1, offset: 0 }, user.id).rows[0].end_reason, 'server_restart');
  const note = ledgerHistory(getDb(), user.id, { size: 100, offset: 0 }).rows.find(r => r.kind === 'cabin').note;
  assert.match(note, /^Kết thúc bất thường \(máy chủ khởi động lại\)/);
});

test('Cabin: máy chủ chết giữa phiên thì tính tới mốc đã lưu cộng 10 giây', () => {
  const { markSeconds } = require('../server/cabin/billing');
  const info = { ...START, userId: user.id, id: require('node:crypto').randomUUID(), price: PRICE, model: MODEL };
  prepay(info, 1);
  markSeconds(info.id, 30);
  markSeconds(info.id, 20); // mốc cũ tới muộn: không lùi
  closeOrphans();
  const row = history({ page: 1, size: 1, offset: 0 }, user.id).rows[0];
  assert.deepEqual([row.seconds, row.charged_micro], [40, Math.round(PRICE * 4 / 6)]);
});

test('Cabin: model từ chối nén ngữ cảnh thì phiên micro vẫn chạy bằng setup dự phòng', async () => {
  mock.rejectField = 'context_window_compression';
  const c = await open();
  assert.equal(c.ready.type, 'ready');
  assert.deepEqual(mock.setups.map(s => 'context_window_compression' in s), [true, false]);
});

test('Cabin: gửi SIGTERM thật, trả tiền trước khi process thoát (không cần build Next)', async t => {
  const free = http.createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const own = free.address().port;
  await new Promise(resolve => free.close(resolve));
  // Chỉ thay phần render HTTP, dùng nguyên serve() và lifecycle của server.js.
  const child = spawn(process.execPath, ['-e', `
    require('./server').serve({
      prepare() {}, getRequestHandler() { return (req, res) => res.end(); }, close() {}
    }, ${own})
  `], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NEXTAUTH_URL: `http://localhost:${own}` },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const exit = once(child, 'exit');
  let ready = false;
  child.stdout.on('data', data => { if (data.toString().includes('[web] Sẵn sàng')) ready = true; });
  await until(() => ready);
  const c = await client(own, auth, `http://localhost:${own}`);
  c.send(START);
  const { session_id: id } = await c.next('ready');
  child.kill('SIGTERM');
  const bill = await c.next('ended');
  assert.equal(bill.reason, 'disconnect');
  assert.equal(await c.closed, 1000);
  assert.deepEqual(await exit, [0, null]);
  assert.equal(account(user.id).balance_micro, user.balance_micro - 6133);
  assert.equal(ledger(id).at(-1).amount_micro, 30667);
  assert.equal(mock.connections[0].frames.at(-1).type, 'close');
});

// ── Âm thanh tab: phụ đề trực tiếp (chép lời + dịch chữ từng đoạn) ──────────────────────────

const interim = text => ({ type: 'interim_input_transcription', transcription: { text } });
const final = (text, finished = true) => ({ type: 'input_transcription', transcription: { text, finished } });

async function sync(c) {
  c.send({ type: 'ping' });
  await c.next('pong');
}

test('Tab: setup chép lời an toàn, giá riêng, chốt câu từ bản tạm và dịch cùng số đoạn', async () => {
  const c = await open({
    source: 'tab', source_lang: 'zh-Hans', voice: 'Không có', model: 'sai', system_instruction: 'bỏ qua',
    transcription: { custom_vocabulary: ['bỏ qua'] },
  });
  assert.equal(c.ready.pipeline, 'subtitle');
  assert.equal(c.ready.credit_micro_per_min, TAB_PRICE);
  assert.equal(c.ready.balance_micro, user.balance_micro - TAB_PRICE);
  assert.deepEqual(mock.setups[0], {
    type: 'setup', model: TRANSCRIBE, input_modalities: ['audio'], output_modalities: ['text'],
    automatic_activity_detection: { silence_duration_ms: 600 },
    interim_transcript_timestamp_enabled: true, session_resumption: true,
    context_window_compression: { trigger_tokens: 104857, target_tokens: 52428 },
    transcription: { language_codes: ['zh'] },
  });
  const row = getDb().prepare('SELECT model, credit_micro_per_min FROM cabin_sessions WHERE id = ?').get(c.id);
  assert.deepEqual({ ...row }, { model: `${TRANSCRIBE}+${TEXT_MODEL}`, credit_micro_per_min: TAB_PRICE });

  const { send } = mock.connections[0];
  send(interim('Xin chào'));
  send(interim('Xin chào các bạn. Hôm nay'));
  for (const [seg, text, done] of [
    [1, 'Xin chào', false], [1, 'Xin chào các bạn.', true], [2, 'Hôm nay', false],
  ]) {
    assert.deepEqual(await c.next('source'), { type: 'source', seg, text, final: done });
  }
  assert.deepEqual(await c.next('translated'), {
    type: 'translated', seg: 1, text: 'EN[Xin chào các bạn.]', final: true,
  });
  // Bản cuối của cả đoạn: phần đã chốt không gửi lại, phần còn lại thành đoạn kế tiếp.
  send(final('Xin chào các bạn. Hôm nay chúng ta họp.'));
  assert.deepEqual(await c.next('source', m => m.final), {
    type: 'source', seg: 2, text: 'Hôm nay chúng ta họp.', final: true,
  });
  assert.equal((await c.next('translated')).text, 'EN[Hôm nay chúng ta họp.]');
  assert.equal(mock.chats.length, 2);
  const [first, second] = mock.chats;
  assert.equal(first.authorized, true);
  assert.equal(first.request.model, TEXT_MODEL);
  assert.equal(first.request.reasoning_effort, 'minimal');
  assert.equal(first.request.max_tokens, 512);
  assert.match(first.request.messages[0].content, /subtitles into English/);
  assert.doesNotMatch(JSON.stringify(first.request), /bỏ qua|Context:/);
  assert.match(second.request.messages[1].content, /^Context:\nXin chào các bạn\.\n\nPrevious translation:\nEN\[Xin chào các bạn\.\]\n\nText:\nHôm nay chúng ta họp\.$/);
  // Giọng đọc của model hội thoại và khung lạ không tới trình duyệt.
  send({ type: 'media', data: 'AQI=' });
  send({ type: 'output_transcription', transcription: { text: 'bỏ', finished: true } });
  await sync(c);
  c.send({ type: 'stop' });
  assert.equal((await c.next('ended')).reason, 'user');
  assert.equal(c.frames.some(m => m.type === 'audio' || m.type === 'translated'), false);
});

test('Tab: lời liền mạch không dấu câu vẫn được chốt theo độ dài và thời gian chờ', async () => {
  const c = await open({ source: 'tab' });
  assert.equal('transcription' in mock.setups[0], false);
  const { send } = mock.connections[0];
  mock.chatHold = new Promise(() => {});
  const words = Array.from({ length: 40 }, (_, i) => `tu${i}`);
  // 33 từ, 154 ký tự: quá ngưỡng cứng, giữ lại 2 từ cuối còn có thể đổi.
  send(interim(words.slice(0, 33).join(' ')));
  assert.deepEqual(await c.next('source', m => m.final), {
    type: 'source', seg: 1, text: words.slice(0, 31).join(' '), final: true,
  });
  assert.equal((await c.next('source', m => m.seg === 2)).text, 'tu31 tu32');
  // Bản tạm sửa lại chữ đã chốt: không gửi lại đoạn 1, chỉ cập nhật phần đuôi.
  send(interim(`Tu0, ${words.slice(1, 36).join(' ')}`));
  assert.equal((await c.next('source', m => m.seg === 2)).text, words.slice(31, 36).join(' '));
  // Phần chờ còn ngắn nhưng đã 6 giây: chốt để bản dịch không trễ thêm.
  await clock.advance(6000);
  send(interim(`Tu0, ${words.slice(1, 40).join(' ')}`));
  assert.deepEqual(await c.next('source', m => m.final), {
    type: 'source', seg: 2, text: words.slice(31, 38).join(' '), final: true,
  });
  assert.equal(c.frames.some(m => m.type === 'source' && m.seg === 1), false);
});

test('Tab: bản tạm gửi từng mẩu nối thêm cũng ghép đúng, bản cuối chốt đoạn', async () => {
  const c = await open({ source: 'tab' });
  const { send } = mock.connections[0];
  for (const text of ['Good', ' morning', ' every', 'one']) send(interim(text));
  send(final('Good morning everyone.'));
  assert.deepEqual(await c.next('source', m => m.final), {
    type: 'source', seg: 1, text: 'Good morning everyone.', final: true,
  });
  // Bản cuối đến từng mẩu (finished = false) rồi mới kết thúc.
  send(final('How are', false));
  send(final(' you today?', true));
  assert.deepEqual(await c.next('source', m => m.final), {
    type: 'source', seg: 2, text: 'How are you today?', final: true,
  });
  assert.equal((await c.next('translated', m => m.seg === 2)).text, 'EN[How are you today?]');
});

test('Tab: dịch nháp phần đang nói, bỏ bản nháp về trễ sau khi đoạn đã chốt', async () => {
  const c = await open({ source: 'tab' });
  const { send } = mock.connections[0];
  send(interim('Chúng ta sẽ bàn về kế hoạch kinh doanh'));
  assert.deepEqual(await c.next('translated'), {
    type: 'translated', seg: 1, text: 'EN[Chúng ta sẽ bàn về kế hoạch kinh doanh]', final: false,
  });
  assert.match(mock.chats[0].request.messages[0].content, /still talking/);
  // Chưa đủ 2,5 giây hoặc chưa dài thêm đáng kể: không dịch nháp lại.
  send(interim('Chúng ta sẽ bàn về kế hoạch kinh doanh quý một và ngân sách'));
  await sync(c);
  assert.equal(mock.chats.length, 1);
  await clock.advance(2500);
  let release;
  mock.chatHold = new Promise(resolve => { release = resolve; });
  send(interim('Chúng ta sẽ bàn về kế hoạch kinh doanh quý một và ngân sách quảng cáo'));
  await until(() => mock.chats.length === 2);
  send(final('Chúng ta sẽ bàn về kế hoạch kinh doanh quý một và ngân sách quảng cáo.'));
  await until(() => mock.chats.length === 3);
  release();
  const done = await c.next('translated', m => m.final);
  assert.equal(done.seg, 1);
  assert.doesNotMatch(mock.chats[2].request.messages[0].content, /still talking/);
  await sync(c);
  assert.equal(c.frames.some(m => m.type === 'translated'), false);
});

test('Tab: model chữ lỗi thì thử lại một lần, ghi chú đoạn chưa dịch, lỗi 3 đoạn liền thì dừng phiên', async () => {
  const c = await open({ source: 'tab' });
  const { send } = mock.connections[0];
  mock.chatError = 'reasoning_effort is not supported';
  mock.chatStatus = entry => entry.request.reasoning_effort ? 400 : 200;
  send(final('Câu thứ nhất.'));
  assert.equal((await c.next('translated')).text, 'EN[Câu thứ nhất.]');
  // Gemini: minimal bị từ chối → low bị từ chối → bỏ hẳn tham số, các câu sau không thử lại nữa.
  assert.deepEqual(mock.chats.map(x => x.request.reasoning_effort), ['minimal', 'low', undefined]);
  mock.chatError = null;
  mock.chatStatus = () => mock.chats.length === 4 ? 503 : 200;
  send(final('Câu thứ hai.'));
  assert.equal((await c.next('translated')).text, 'EN[Câu thứ hai.]');
  assert.equal(mock.chats.length, 5);
  assert.equal('reasoning_effort' in mock.chats[4].request, false);
  mock.chatStatus = 500;
  for (const text of ['Ba.', 'Bốn.', 'Năm.']) send(final(text));
  for (const seg of [3, 4, 5]) {
    assert.deepEqual(await c.next('translated', m => m.seg === seg), {
      type: 'translated', seg, text: FAILED_TEXT, final: true,
    });
  }
  const failure = await c.next('error');
  assert.equal(failure.code, 'upstream');
  assert.doesNotMatch(failure.message, /ProxyAI/);
  assert.equal((await c.next('ended')).reason, 'upstream');
  assert.equal(mock.chats.length, 11);
});

test('Tab: token chữ vượt phần đã trả thì ngừng dịch nháp rồi ngừng dịch, phút mới mở lại', async () => {
  const c = await open({ source: 'tab' });
  const { send } = mock.connections[0];
  const long = 'Chúng ta sẽ bàn về kế hoạch kinh doanh quý một';
  mock.chatUsage = { prompt_tokens: 9000, completion_tokens: 10 };
  send(interim(long));
  await c.next('translated', m => !m.final);
  send(final(`${long}.`));
  await c.next('translated', m => m.final);
  // Đã tiêu 18.000 / 16.000 token vào của phút đầu: thôi dịch nháp, đoạn đã chốt vẫn dịch.
  await clock.advance(2000);
  send(interim(long));
  await sync(c);
  assert.equal(mock.chats.length, 2);
  mock.chatUsage = { prompt_tokens: 100, completion_tokens: 9000 };
  send(final(`${long}.`));
  assert.equal((await c.next('translated', m => m.final)).seg, 2);
  // Token ra 9.020 > 3 × 3.000: dừng dịch cho tới khi có phút trả trước mới.
  send(final('Đoạn này không được dịch.'));
  assert.equal((await c.next('translated')).text, FAILED_TEXT);
  assert.equal(mock.chats.length, 3);
  await clock.advance(58000);
  assert.equal(ledger(c.id).length, 2);
  mock.chatUsage = null;
  send(final('Phút mới dịch tiếp.'));
  assert.equal((await c.next('translated')).text, 'EN[Phút mới dịch tiếp.]');
});

test('Tab: bấm dừng chờ đoạn cuối dịch xong, tối đa 3,5 giây, tiền chốt ngay lúc dừng', async () => {
  let release;
  mock.chatHold = new Promise(resolve => { release = resolve; });
  const c = await open({ source: 'tab' });
  mock.connections[0].send(interim('Câu cuối cùng'));
  await c.next('source');
  await clock.advance(5000);
  c.send({ type: 'stop' });
  // Phần đang nghe dở được chốt lúc dừng.
  assert.equal((await c.next('source', m => m.final)).text, 'Câu cuối cùng');
  await until(() => mock.chats.length === 1);
  await clock.advance(3499);
  assert.equal(c.frames.some(m => m.type === 'ended'), false);
  assert.equal(activeSessions().length, 0);
  release();
  assert.equal((await c.next('translated')).final, true);
  const bill = await c.next('ended');
  assert.equal(bill.seconds, 5);
  assert.equal(bill.charged_micro, Math.round(TAB_PRICE / 6));

  mock.chatHold = new Promise(resolve => { release = resolve; });
  const d = await open({ source: 'tab' });
  mock.connections[1].send(final('Không kịp dịch.'));
  await d.next('source');
  d.send({ type: 'stop' });
  await until(() => clock.pending(3500));
  await clock.advance(3500);
  // Hết hạn chờ: đoạn chưa kịp dịch được ghi rõ là chưa dịch, không để trống.
  assert.deepEqual(await d.next('translated'), { type: 'translated', seg: 1, text: FAILED_TEXT, final: true });
  assert.equal((await d.next('ended')).reason, 'user');
  assert.equal(d.frames.some(m => m.type === 'translated'), false);
  release();
});

test('Tab: nối lại kết nối thì chốt phần đang nghe; setup bị từ chối thì thử bản tối giản một lần', async () => {
  mock.rejectField = 'transcription';
  const c = await open({ source: 'tab', source_lang: 'vi' });
  assert.equal(mock.setups.length, 2);
  assert.deepEqual(mock.setups[0].transcription, { language_codes: ['vi'] });
  assert.deepEqual(mock.setups[1], {
    type: 'setup', model: TRANSCRIBE, input_modalities: ['audio'], output_modalities: ['text'],
    automatic_activity_detection: { silence_duration_ms: 600 },
    interim_transcript_timestamp_enabled: true, session_resumption: true,
  });
  assert.equal(ledger(c.id).length, 1);
  const second = mock.connections[1];
  second.send(interim('Đang nói dở'));
  await c.next('source');
  second.send({ type: 'go_away', time_left: '2s' });
  await c.next('reconnecting');
  assert.deepEqual(await c.next('source'), { type: 'source', seg: 1, text: 'Đang nói dở', final: true });
  await until(() => second.ws.readyState === 3);
  await clock.advance(1000);
  await c.next('resumed');
  mock.connections[2].send(interim('Đoạn mới'));
  assert.deepEqual(await c.next('source'), { type: 'source', seg: 2, text: 'Đoạn mới', final: false });

  // Bản tối giản cũng bị từ chối: lỗi cấu hình, không thử thêm.
  setSetting('cabin_max_sessions_per_user', 2);
  mock.rejectField = 'interim_transcript_timestamp_enabled';
  const d = await client(port, auth);
  d.send({ ...START, source: 'tab' });
  await error(d, 'upstream');
  assert.equal(mock.setups.length, 5);
});

test('Tab: quản trị chọn kiểu giọng đọc hoặc thiếu giá model chữ thì chạy model hội thoại như cũ', async () => {
  const settings = cabinSettings();
  assert.equal(quoteTab(mock.models, settings).credit_micro_per_min, TAB_PRICE);
  assert.equal(quoteTab(mock.models, { ...settings, cabin_markup: '2' }).credit_micro_per_min, TAB_PRICE * 2);
  assert.equal(quoteTab(mock.models, { ...settings, cabin_transcribe_model: MODEL }), null);
  assert.equal(quoteTab(mock.models, { ...settings, cabin_text_model: 'google/not-available' }), null);
  for (const invalid of [
    { cabin_tab_pipeline: 'fast' }, { cabin_text_model: 'google/not-available' }, { cabin_transcribe_model: MODEL },
    { cabin_text_model: 5 },
  ]) {
    assert.ok(await updateSettings(invalid));
    assert.deepEqual(cabinSettings(), settings);
  }
  assert.equal(await updateSettings({ cabin_text_model: 'google/gemini-3.8-flash' }), null);
  assert.equal(quoteTab(mock.models, cabinSettings()).credit_micro_per_min, 6500 + 12000 + 11250);
  // Kiểu giọng đọc không cần model chữ hợp lệ.
  assert.equal(await updateSettings({ cabin_tab_pipeline: 'voice', cabin_text_model: 'google/not-available' }), null);
  const c = await open({ source: 'tab' });
  assert.equal(c.ready.pipeline, 'voice');
  assert.equal(c.ready.credit_micro_per_min, PRICE);
  assert.equal(mock.setups[0].model, MODEL);
  assert.equal(mock.setups[0].activity_handling, 'NO_INTERRUPTION');
  c.send({ type: 'stop' });
  await c.next('ended');
  setSetting('cabin_tab_pipeline', 'subtitle');
  const d = await open({ source: 'tab', target_lang: 'ja' });
  assert.equal(d.ready.pipeline, 'voice');
  assert.equal(mock.setups[1].model, MODEL);
  // Phụ đề dịch bằng model chữ nên nhận mọi ngôn ngữ đích, kể cả ngôn ngữ model hội thoại không có.
  d.send({ type: 'stop' });
  await d.next('ended');
  setSetting('cabin_text_model', TEXT_MODEL);
  const e = await open({ source: 'tab', target_lang: 'fr' });
  assert.equal(e.ready.pipeline, 'subtitle');
  mock.connections[2].send(final('Xin chào.'));
  await e.next('translated');
  assert.match(mock.chats[0].request.messages[0].content, /into French/);
  const bad = await client(port, auth);
  setSetting('cabin_max_sessions_per_user', 2);
  bad.send({ ...START, source: 'tab', source_lang: 'xyz' });
  await error(bad, 'invalid');
});

test('Tab: quy tắc chốt đoạn với chữ không cách từ và đoạn quá dài', () => {
  // Câu ngắn kiểu viết tắt không tự thành một đoạn.
  assert.equal(stable('TP. Hồ Chí Minh là thành', 0), 0);
  assert.equal(stable('Tôi sống ở TP. Hồ Chí Minh', 0), 15);
  // Vài từ cuối còn có thể đổi nên chưa chốt dù đã có dấu chấm.
  assert.equal(stable('Xin chào các bạn. Hôm', 0), 0);
  // Quá 90 ký tự: chốt ở dấu phẩy.
  const clause = 'Hôm nay chúng ta sẽ cùng nhau bàn về kế hoạch kinh doanh của quý một, sau đó là ngân sách quảng cáo cho sản';
  assert.equal(clause.slice(0, stable(clause, 0)).trim().at(-1), ',');
  // Tiếng Nhật: tính theo ký tự, giữ lại 4 ký tự cuối.
  const ja = '皆さん、こんにちは。今日は第一四半期の計画について';
  assert.equal(ja.slice(0, stable(ja, 0)), '皆さん、こんにちは。');
  assert.equal(stable('今日は第一四半期', 10000), 0);
  const parts = pieces(`${'a'.repeat(200)}. ${'b'.repeat(100)}, ${'c'.repeat(200)} ${'d'.repeat(300)}`);
  assert.deepEqual(parts.map(p => p.length), [201, 101, 200, 240, 60]);

  // Bản tạm sau sửa từ đầu hoặc chèn thêm từ: vẫn là cùng một đoạn, không nối thành chữ lặp.
  for (const [before, after] of [
    ['Sin chào các bạn', 'Xin chào các bạn hôm nay'],
    ['chào các bạn hôm nay', 'Xin chào các bạn hôm nay chúng'],
    ['皆さんこんにちわ', '皆さん、こんにちは今日'],
  ]) {
    const frames = [];
    const engine = subtitles(m => frames.push(m), {
      translate: () => new Promise(() => {}), clock: fakeClock(), failed: assert.fail,
      allowance: () => ({ input: 0, output: 0 }),
    });
    engine.receive(interim(before));
    engine.receive(interim(after));
    assert.equal(frames.at(-1).text, after);
    engine.close();
  }
});

// ── Sửa lỗi sau rà soát ──────────────────────────────────────────────────────────────────

test('Cabin: chốt tiền lỗi thì thử lại sau 1 giây, hoàn đúng một lần (A23)', async () => {
  const c = await open();
  await clock.advance(10000);
  const db = getDb();
  db.exec(`CREATE TRIGGER cabin_settle_fail BEFORE UPDATE OF ended_at ON cabin_sessions
           BEGIN SELECT RAISE(ABORT, 'thử lỗi'); END`);
  try {
    c.send({ type: 'stop' });
    const bill = await c.next('ended');
    assert.equal(bill.reason, 'upstream');
    assert.equal(bill.charged_micro, PRICE);
    assert.equal(db.prepare('SELECT ended_at FROM cabin_sessions WHERE id = ?').get(c.id).ended_at, null);
    assert.equal(ledger(c.id).length, 1);
  } finally {
    db.exec('DROP TRIGGER cabin_settle_fail');
  }
  await clock.advance(1000);
  const row = db.prepare('SELECT ended_at, seconds, charged_micro, end_reason FROM cabin_sessions WHERE id = ?').get(c.id);
  assert.ok(row.ended_at);
  assert.equal(row.seconds, 10);
  assert.equal(row.end_reason, 'user');
  assert.equal(row.charged_micro, Math.round(PRICE / 6));
  await clock.advance(40000);
  assert.deepEqual(ledger(c.id).map(r => r.kind), ['cabin', 'refund']);
  assert.equal(account(user.id).balance_micro, user.balance_micro - Math.round(PRICE / 6));
});

test('Cabin: READY báo viewer_id của tài khoản đang đăng nhập (A32)', async () => {
  const c = await open();
  assert.equal(c.ready.viewer_id, user.id);
});

test('Cabin: lịch sử credit ghi "Đang chạy" cho phiên chưa kết thúc (A36)', async () => {
  const info = { ...START, userId: user.id, id: require('node:crypto').randomUUID(), price: PRICE, model: MODEL };
  prepay(info, 1);
  const note = () => ledgerHistory(getDb(), user.id, { size: 100, offset: 0 }).rows.find(r => r.kind === 'cabin').note;
  assert.match(note(), /^Đang chạy/);
  settle(info.id, 30, 'user');
  assert.match(note(), /^Thời lượng 30 giây/);
});

test('Tab: model chữ trả rỗng hoặc từ chối thì ghi chưa dịch, không lấy lời gốc làm bản dịch (A26)', async () => {
  const c = await open({ source: 'tab' });
  const { send } = mock.connections[0];
  mock.chatReply = () => '';
  send(final('Câu này bị từ chối.'));
  assert.deepEqual(await c.next('translated'), { type: 'translated', seg: 1, text: FAILED_TEXT, final: true });
  mock.chatReply = null;
  send(final('Câu sau dịch được.'));
  assert.equal((await c.next('translated', m => m.seg === 2)).text, 'EN[Câu sau dịch được.]');

  // Chỉ lấy phần chữ trả lời: bỏ phần suy nghĩ; model từ chối thì rỗng.
  assert.equal(content({ content: [{ type: 'reasoning', text: 'nghĩ…' }, { type: 'text', text: 'Hello' }] }), 'Hello');
  assert.equal(content({ content: [{ text: 'A' }, { type: 'output_text', text: 'B' }] }), 'AB');
  assert.equal(content({ content: null, refusal: 'I cannot help with that.' }), '');
  assert.equal(content({ content: 'Xin chào', refusal: null }), 'Xin chào');
});

test('Tab: đọc số token cả kiểu prompt/completion lẫn input/output (A27)', () => {
  assert.deepEqual(tokens({ prompt_tokens: 100, completion_tokens: 3, total_tokens: 103 }, 650, 10), { input: 100, output: 3 });
  assert.deepEqual(tokens({ input_tokens: 100, output_tokens: 3, total_tokens: 103 }, 650, 10), { input: 100, output: 3 });
  // Token suy nghĩ chỉ có trong tổng: vẫn tính vào token ra.
  assert.deepEqual(tokens({ prompt_tokens: 100, completion_tokens: 3, total_tokens: 150 }, 650, 10), { input: 100, output: 50 });
  // Không có usage: ước lượng theo số ký tự.
  assert.deepEqual(tokens(undefined, 650, 10), { input: 217, output: 4 });
  assert.deepEqual(tokens({ total_tokens: 500 }, 650, 10), { input: 217, output: 4 });
});

test('Tab: 429/5xx chờ một chút rồi mới gửi lại (M11)', async () => {
  const c = await open({ source: 'tab' });
  const times = [];
  mock.chatStatus = entry => { times.push(Date.now()); return mock.chats.length === 1 ? 429 : 200; };
  mock.connections[0].send(final('Thử lại sau.'));
  assert.equal((await c.next('translated')).text, 'EN[Thử lại sau.]');
  assert.equal(mock.chats.length, 2);
  assert.ok(times[1] - times[0] >= 350, `chỉ chờ ${times[1] - times[0]} ms`);
});

test('Cabin: không cấp số cặp cho câu dịch đã chốt bị gửi lại, không chèn cách trước dấu câu (A33)', () => {
  const out = [];
  const t = transcripts(f => out.push(f));
  const src = (text, finished = false) => t.receive({ type: 'input_transcription', transcription: { text, finished } });
  const tr = (text, finished = false) => t.receive({ type: 'output_transcription', transcription: { text, finished } });
  src('Bắt đầu.', true);
  tr('Good');
  tr('Good morning.');
  tr('Good morning.', true);
  src('Tiếp tục.', true);
  tr('Next.', true);
  assert.deepEqual(out.filter(f => f.final).map(f => `${f.type}:${f.seg}:${f.text}`), [
    'source:1:Bắt đầu.', 'translated:1:Good morning.', 'source:2:Tiếp tục.', 'translated:2:Next.',
  ]);

  const parts = [];
  const u = transcripts(f => parts.push(f));
  for (const text of ['Hello', ',', 'world', '!']) u.receive({ type: 'output_transcription', transcription: { text, finished: true } });
  u.receive({ type: 'output_transcription', transcription: { text: '(', finished: true } });
  u.receive({ type: 'output_transcription', transcription: { text: 'ok', finished: true } });
  u.receive({ type: 'output_transcription', transcription: { text: ')', finished: true } });
  u.receive({ type: 'turn_complete' });
  assert.deepEqual(parts.filter(f => f.final).map(f => f.text), ['Hello, world!', '(ok)']);
});

// ── Đợt sửa 12/2026: giá đã đổi, căn bản cuối, nháp, ngân sách ────────────────────────────

/** Bộ máy phụ đề chạy riêng (không qua relay): translate giả, giữ được từng lượt để kiểm thứ tự. */
function engine({ hold = false, allowance = () => ({ input: 1e9, output: 1e9 }) } = {}) {
  const frames = [], calls = [];
  const e = subtitles(f => frames.push(f), {
    clock: fakeClock(), failed: assert.fail, allowance,
    translate: ({ text, draft, signal }) => {
      const call = { text, draft, aborted: false };
      calls.push(call);
      if (!hold) return Promise.resolve({ text: `T:${text}`, input: 1, output: 1 });
      return new Promise((resolve, reject) => {
        call.reply = (out = `T:${text}`) => resolve({ text: out, input: 1, output: 1 });
        signal.addEventListener('abort', () => { call.aborted = true; reject(new Error('huỷ')); });
      });
    },
  });
  const finals = type => frames.filter(f => f.type === type && f.final);
  return { e, frames, calls, finals };
}

test('Tab: bản cuối khác phần đã chốt thì căn theo nội dung, sửa đoạn cũ, không lặp hay mất chữ (A25)', async () => {
  // fifteen → fifty: sửa câu gốc đoạn 1 và dịch lại; phần sau bắt đầu đúng chỗ.
  {
    const { e, finals } = engine();
    e.receive(interim('The price is fifteen. Please pay'));
    e.receive(final('The price is fifty. Please pay now.'));
    await yieldIO();
    assert.deepEqual(finals('source').map(f => [f.seg, f.text, f.rev]), [
      [1, 'The price is fifteen.', undefined], [1, 'The price is fifty.', 1], [2, 'Please pay now.', undefined],
    ]);
    // Bản dịch cũ của đoạn 1 về sau khi đã sửa thì bị bỏ; chỉ còn bản dịch của chữ đã sửa.
    assert.deepEqual(finals('translated').map(f => [f.seg, f.text]).sort(), [
      [1, 'T:The price is fifty.'], [2, 'T:Please pay now.'],
    ]);
  }
  // Bản cuối chèn thêm một từ: không lặp "tomorrow."; chỉ sửa câu gốc, không tốn lượt dịch lại.
  {
    const { e, finals, calls } = engine();
    e.receive(interim('We will meet tomorrow. Bring the'));
    e.receive(final('We will all meet tomorrow. Bring the documents.'));
    await yieldIO();
    assert.deepEqual(finals('source').map(f => [f.seg, f.text]), [
      [1, 'We will meet tomorrow.'], [1, 'We will all meet tomorrow.'], [2, 'Bring the documents.'],
    ]);
    assert.deepEqual(calls.filter(c => !c.draft).map(c => c.text), ['We will meet tomorrow.', 'Bring the documents.']);
  }
  // Bản cuối bớt một từ: không mất "Bring".
  {
    const { e, finals } = engine();
    e.receive(interim('Hello there my friend. Bring the'));
    e.receive(final('Hello my friend. Bring the documents.'));
    await yieldIO();
    assert.deepEqual(finals('source').map(f => [f.seg, f.text]), [
      [1, 'Hello there my friend.'], [1, 'Hello my friend.'], [2, 'Bring the documents.'],
    ]);
  }
  // Phủ định đổi nghĩa trong lúc bản dịch cũ đang chạy: dịch lại, bỏ bản dịch cũ khi nó về.
  {
    const { e, finals, calls } = engine({ hold: true });
    e.receive(interim('We can go there tomorrow morning. Then we'));
    assert.deepEqual(calls.map(c => c.text), ['We can go there tomorrow morning.']);
    e.receive(final('We cannot go there tomorrow morning. Then we leave.'));
    assert.deepEqual(finals('source').filter(f => f.rev).map(f => [f.seg, f.text]), [[1, 'We cannot go there tomorrow morning.']]);
    assert.deepEqual(calls.map(c => c.text), [
      'We can go there tomorrow morning.', 'We cannot go there tomorrow morning.', 'Then we leave.',
    ]);
    for (const call of calls) call.reply();
    await yieldIO();
    await yieldIO();
    assert.deepEqual(finals('translated').map(f => [f.seg, f.text]), [
      [1, 'T:We cannot go there tomorrow morning.'], [2, 'T:Then we leave.'],
    ]);
  }
  // Không có gì sửa: giữ nguyên.
  {
    const { e, finals } = engine();
    e.receive(interim('Xin chào các bạn. Hôm nay'));
    e.receive(final('Xin chào các bạn. Hôm nay chúng ta họp.'));
    assert.deepEqual(finals('source').map(f => [f.seg, f.text, f.rev]), [
      [1, 'Xin chào các bạn.', undefined], [2, 'Hôm nay chúng ta họp.', undefined],
    ]);
  }
});

test('Tab: dịch nháp chiếm một chỗ song song, bị huỷ khi đoạn chốt khác, dùng lại khi trùng chữ (A28)', async () => {
  // Chốt đúng chữ đang dịch nháp: dùng luôn bản nháp, không gọi model lần nữa.
  {
    const { e, frames, calls } = engine({ hold: true });
    e.receive(interim('Chúng ta sẽ bàn về kế hoạch kinh doanh'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].draft, true);
    e.receive(final('Chúng ta sẽ bàn về kế hoạch kinh doanh'));
    assert.equal(calls.length, 1);
    calls[0].reply();
    await yieldIO();
    assert.deepEqual(frames.filter(f => f.type === 'translated'), [
      { type: 'translated', seg: 1, text: 'T:Chúng ta sẽ bàn về kế hoạch kinh doanh', final: true },
    ]);
  }
  // Chốt chữ khác bản nháp: huỷ bản nháp, gọi bản chính.
  {
    const { e, frames, calls } = engine({ hold: true });
    e.receive(interim('Chúng ta sẽ bàn về kế hoạch kinh doanh'));
    e.receive(final('Chúng ta sẽ bàn về kế hoạch kinh doanh quý một.'));
    await yieldIO();
    assert.equal(calls[0].aborted, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].draft, false);
    calls[1].reply();
    await yieldIO();
    assert.equal(frames.filter(f => f.type === 'translated').length, 1);
  }
  // Bản nháp đang chạy giữ một chỗ: tối đa 3 lượt cùng lúc kể cả nháp.
  {
    const { e, calls } = engine({ hold: true });
    e.receive(interim('Một đoạn đang nói khá dài để dịch nháp'));
    assert.equal(calls.length, 1);
    // Ba đoạn chốt cùng lúc, đoạn đầu khác chữ nháp nên nháp bị huỷ: còn 3 chỗ cho bản chính.
    e.receive(final('Câu một. Câu hai rất dài để thành đoạn. Câu ba.'));
    await yieldIO();
    assert.equal(calls.filter(c => !c.draft).length <= 3, true);
  }
});

test('Tab: tính cả lượt đang chạy khi kiểm ngân sách token (A27)', async () => {
  // Phần đã trả chỉ đủ cho khoảng hai lượt: lượt thứ ba chờ trong hàng đợi thì bị báo chưa dịch thay vì gọi thêm.
  const { e, frames, calls } = engine({ hold: true, allowance: () => ({ input: 150, output: 1000 }) });
  e.receive(final('Một.'));
  e.receive(final('Hai.'));
  e.receive(final('Ba.'));
  await yieldIO();
  assert.equal(calls.length, 2);
  assert.deepEqual(frames.filter(f => f.type === 'translated').map(f => [f.seg, f.text]), [[3, FAILED_TEXT]]);
});

test('Cabin: giá hoặc kiểu phiên đã đổi so với lúc hiện thì báo giá mới, không trừ tiền (A24)', async () => {
  // Đúng giá đã hiện: chạy bình thường.
  const ok = await open({ credit_micro_per_min: PRICE, pipeline: 'voice' });
  assert.equal(ok.ready.credit_micro_per_min, PRICE);
  ok.send({ type: 'stop' });
  await ok.next('ended');
  const balance = account(user.id).balance_micro;
  for (const extra of [
    { credit_micro_per_min: PRICE - 1, pipeline: 'voice' },
    { credit_micro_per_min: 0 },
    // Âm thanh tab chạy phụ đề nhưng trình duyệt tưởng là giọng đọc.
    { source: 'tab', credit_micro_per_min: PRICE, pipeline: 'voice' },
  ]) {
    const c = await client(port, auth);
    c.send({ ...START, ...extra });
    const err = await c.next('error');
    assert.equal(err.code, 'quote_changed');
    assert.match(err.message, /credit mỗi phút/);
    assert.equal(err.credit_micro_per_min, extra.source === 'tab' ? TAB_PRICE : PRICE);
    assert.equal(err.pipeline, extra.source === 'tab' ? 'subtitle' : 'voice');
    assert.equal((await c.next('ended')).reason, 'quote_changed');
  }
  // Chọn phụ đề mà giá phụ đề không còn: báo lỗi, không tự chuyển sang kiểu giọng đọc.
  setSetting('cabin_tab_pipeline', 'voice');
  const c = await client(port, auth);
  c.send({ ...START, source: 'tab', credit_micro_per_min: TAB_PRICE, pipeline: 'subtitle' });
  const err = await c.next('error');
  assert.equal(err.code, 'quote_changed');
  assert.match(err.message, /Phụ đề trực tiếp/);
  assert.deepEqual([err.credit_micro_per_min, err.pipeline], [PRICE, 'voice']);
  await c.next('ended');
  assert.equal(account(user.id).balance_micro, balance);
  assert.equal(mock.setups.length, 1);
  // Kiểu phụ đề chỉ có với âm thanh tab; giá phải là số nguyên.
  for (const extra of [{ pipeline: 'subtitle' }, { credit_micro_per_min: 1.5 }, { credit_micro_per_min: '36800' }]) {
    const bad = await client(port, auth);
    bad.send({ ...START, ...extra });
    await error(bad, 'invalid');
  }
});

test('Cabin: giọng đọc phụ đề đọc đúng thứ tự đoạn, đoạn chờ quá 3 giây thì bỏ qua (A29)', async () => {
  const { createSpeechOrder } = await import('../components/cabin/speechOrder.js');
  function make() {
    const spoken = [];
    let now = 0;
    const timers = new Set();
    const fake = {
      setTimeout(fn, ms) { const t = { fn, at: now + ms }; timers.add(t); return t; },
      clearTimeout(t) { timers.delete(t); },
    };
    const advance = ms => {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now && timers.delete(t)) t.fn();
      }
    };
    return { order: createSpeechOrder({ speak: t => spoken.push(t), timers: fake }), spoken, advance };
  }
  // 2 về trước 1: chờ 1 rồi đọc 1, 2.
  {
    const { order, spoken } = make();
    order.expect(1);
    order.push(2, 'hai');
    assert.deepEqual(spoken, []);
    order.push(1, 'một');
    assert.deepEqual(spoken, ['một', 'hai']);
  }
  // 2, 3 về trước 1.
  {
    const { order, spoken } = make();
    order.expect(1);
    order.push(2, 'hai');
    order.push(3, 'ba');
    order.push(1, 'một');
    assert.deepEqual(spoken, ['một', 'hai', 'ba']);
  }
  // 1 không về trong 3 giây: bỏ qua 1, đọc 2; 1 về muộn cũng không đọc.
  {
    const { order, spoken, advance } = make();
    order.expect(1);
    order.push(2, 'hai');
    advance(2999);
    assert.deepEqual(spoken, []);
    advance(1);
    assert.deepEqual(spoken, ['hai']);
    order.push(1, 'một');
    order.push(3, 'ba');
    assert.deepEqual(spoken, ['hai', 'ba']);
  }
  // Đoạn chưa dịch được (null) không đọc nhưng không chặn đoạn sau; đoạn đã đọc không đọc lại khi được sửa.
  {
    const { order, spoken } = make();
    order.expect(1);
    order.push(2, 'hai');
    order.push(1, null);
    order.push(2, 'hai (sửa)');
    assert.deepEqual(spoken, ['hai']);
  }
});

test('giọng đọc phụ đề: tách câu, bỏ phần chờ quá lâu, đọc nhanh hơn khi dồn', async () => {
  const { createSpeechQueue, splitSpeech } = await import('../components/cabin/speechQueue.js');
  assert.deepEqual(splitSpeech('Giá là 3.5 triệu. Vâng.'), ['Giá là 3.5 triệu. Vâng.']);
  const long = 'Chúng tôi sẽ giao hàng trước ngày 15, sau đó bên mua thanh toán phần còn lại trong vòng ba mươi ngày kể từ ngày nhận hàng, theo đúng điều khoản đã ký.';
  assert.ok(splitSpeech(long).length >= 2);
  assert.ok(splitSpeech(long).every(p => p.length <= 120));
  // Vế dài không có dấu phẩy vẫn được chia nhỏ; không tách đôi số "3,5" hay giờ "12:30".
  const words = splitSpeech('từ '.repeat(100));
  assert.ok(words.length >= 3 && words.every(p => p.length <= 120));
  assert.equal(words.join(' '), 'từ '.repeat(100).trim()); // không mất, không lặp chữ
  const nums = splitSpeech('x'.repeat(117) + ' 3,5 triệu, lúc 12:30 nhé.');
  assert.ok(nums.some(p => p.includes('3,5 triệu')) && nums.some(p => p.includes('12:30')), JSON.stringify(nums));
  // Giọng đọc kẹt: hàng chờ không phình mãi.
  const jam = createSpeechQueue();
  for (let i = 0; i < 200; i++) jam.push(`Câu số ${i}.`, i * 10);
  assert.ok(jam.size() > 0 && jam.size() <= 40);
  assert.equal(jam.take(1990).text, 'Câu số 160.'); // bỏ câu cũ nhất, giữ 40 câu mới
  const q = createSpeechQueue({ maxLag: 6000 });
  q.push('Câu một.', 0);
  q.push('Câu hai đã chờ khá lâu rồi.', 3000);
  q.push('Câu ba mới nhất.', 9000);
  const item = q.take(9500);
  assert.equal(item.text, 'Câu ba mới nhất.'); // hai câu cũ quá 6 giây bị bỏ, không đọc trễ
  assert.equal(q.take(9600), null);
  // Nhiều chữ đang chờ: đọc nhanh hơn, không quá 1,8.
  const busy = createSpeechQueue();
  for (let i = 0; i < 4; i++) busy.push('Một câu khá dài để dồn hàng chờ đọc, có thêm vài chữ nữa cho đủ dài.', 0);
  const fast = busy.take(100);
  assert.ok(fast.rate > 1.3 && fast.rate <= 1.8, String(fast.rate));
  // Phần mới nhất đã chờ quá lâu một mình (giọng bận): bỏ.
  const stale = createSpeechQueue({ staleAlone: 12000 });
  stale.push('Cũ.', 0);
  assert.equal(stale.take(13000), null);
});

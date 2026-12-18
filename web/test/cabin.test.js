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
const port = 3222;
Object.assign(process.env, {
  DATA_DIR: tmp, DEV_LOGIN: '1', NEXTAUTH_SECRET: 'x', NEXTAUTH_URL: `http://localhost:${port}`,
  AI_API_KEY: 'mock-only', AI_BASE_URL: 'http://127.0.0.1:3221/v1',
});

const { mockLive, MODEL } = require('./mock-live-upstream');
const { client, cookie, START, AUDIO } = require('./cabin-client');
const { createRelay } = require('../server/cabin/relay');
const { liveModels, quote } = require('../server/cabin/live-models');
const { cabinSettings, updateSettings } = require('../server/cabin/settings');
const { activeSessions, stopSession, history } = require('../server/cabin/sessions');
const { account, prepay, settle, closeOrphans } = require('../server/cabin/billing');
const { makeSetup } = require('../server/cabin/frames');
const { CABIN_MAX_AUDIO_FRAME_B64 } = require('../server/cabin/protocol');
const { getDb, setSetting, DEFAULT_SETTINGS } = require('../server/db');
const { upsertUserOnLogin, adminAdjust } = require('../server/billing');
const { ledgerHistory } = require('../server/paging');

const PRICE = 36800;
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
  mock = await mockLive(3221);
  process.env.CABIN_UPSTREAM_URL = mock.url;
});

beforeEach(async () => {
  clock = fakeClock();
  relay = createRelay({ clock });
  server = http.createServer().on('upgrade', relay.upgrade);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (key.startsWith('cabin_')) setSetting(key, value);
  }
  user = upsertUserOnLogin({ email: `user-${++seq}@example.org` });
  auth = await cookie(user.email);
  Object.assign(mock, {
    setups: [], connections: [], pauseSetup: false, rejectSetup: false, modelsError: false, overlapping: false,
    ignorePing: false,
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
  const isolated = await mockLive(3223);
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
  assert.match(rows[0].note, /^Thời lượng 61 giây · dịch sang /);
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
  process.env.NEXTAUTH_URL = 'https://dich.airender.vn';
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
  const plain = makeSetup({ ...START, voice: 'Puck', target_lang: 'lo' }, MODEL, offer);
  assert.equal('voice' in plain, false);
  // Model không có thinking_levels (gemini-3.8-live) và ngôn ngữ Live không nhận language_code.
  assert.equal('thinking_level' in plain, false);
  assert.equal('language_code' in plain, false);
  assert.match(plain.system_instruction, /into Lao.*stay silent/);
  const tab = makeSetup({ ...START, source: 'tab' }, MODEL, offer);
  assert.equal(tab.activity_handling, 'NO_INTERRUPTION');
  assert.deepEqual(tab.automatic_activity_detection, { silence_duration_ms: 300, end_of_speech_sensitivity: 1 });
  assert.match(tab.system_instruction, /simultaneous interpreter/);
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

test('Cabin: dọn phiên treo không hoàn, không ghi lặp phút đã trả', () => {
  const info = { ...START, userId: user.id, id: 'orphan', price: PRICE, model: MODEL };
  prepay(info, 1);
  assert.throws(() => prepay(info, 1));
  closeOrphans();
  closeOrphans();
  assert.equal(ledger(info.id).length, 1);
  assert.equal(account(user.id).balance_micro, user.balance_micro - PRICE);
  assert.equal(activeSessions().length, 0);
  assert.equal(settle(info.id, 0, 'user').charged_micro, PRICE);
  assert.equal(history({ page: 1, size: 1, offset: 0 }, user.id).rows[0].end_reason, 'disconnect');
});

test('Cabin: gửi SIGTERM thật, trả tiền trước khi process thoát (không cần build Next)', async t => {
  // Chỉ thay phần render HTTP, dùng nguyên serve() và lifecycle của server.js.
  const child = spawn(process.execPath, ['-e', `
    require('./server').serve({
      prepare() {}, getRequestHandler() { return (req, res) => res.end(); }, close() {}
    }, 3224)
  `], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NEXTAUTH_URL: 'http://localhost:3224' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const exit = once(child, 'exit');
  let ready = false;
  child.stdout.on('data', data => { if (data.toString().includes('[web] Sẵn sàng')) ready = true; });
  await until(() => ready);
  const c = await client(3224, auth, 'http://localhost:3224');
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

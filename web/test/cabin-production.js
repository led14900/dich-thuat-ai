/**
 * Smoke sau npm run build: node test/cabin-production.js
 * Chạy thật node server.js, đăng nhập qua next-auth/dev, thử trang cũ, API, relay và SIGTERM.
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { mockLive } = require('./mock-live-upstream');
const { client, START, AUDIO } = require('./cabin-client');

let port, base; // cổng trống do hệ điều hành cấp, đặt trong main()
const adminEmail = 'admin-cabin@example.org';
const userEmail = `cabin-${Date.now()}@example.org`;
const dataDir = '/tmp/cabin-a-data';

async function login(email) {
  const csrf = await fetch(`${base}/api/auth/csrf`);
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const res = await fetch(`${base}/api/auth/callback/dev`, {
    method: 'POST', headers: { cookie }, redirect: 'manual',
    body: new URLSearchParams({ csrfToken, email, json: 'true', callbackUrl: base }),
  });
  const session = res.headers.getSetCookie().find(c => c.startsWith('next-auth.session-token='));
  assert.ok(session, 'Đăng nhập DEV_LOGIN không thành công');
  return session.split(';')[0];
}

async function api(path, cookie, method = 'GET', body, status = 200) {
  const res = await fetch(`${base}${path}`, {
    headers: { cookie, 'Content-Type': 'application/json' }, method, body: JSON.stringify(body),
  });
  assert.equal(res.status, status, `${method} ${path}: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const free = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  port = free.address().port;
  await new Promise(resolve => free.close(resolve));
  base = `http://localhost:${port}`;
  process.env.NEXTAUTH_URL = base;
  process.env.AI_API_KEY = 'mock-only';
  const mock = await mockLive();
  mock.demo = true;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: require('node:path').join(__dirname, '..'),
    env: {
      ...process.env, DATA_DIR: dataDir, DEV_LOGIN: '1', NEXTAUTH_SECRET: 'x', ADMIN_EMAILS: adminEmail,
      PORT: String(port), CABIN_UPSTREAM_URL: mock.url, NEXT_TELEMETRY_DISABLED: '1',
      // Dịch chữ của Cabin (phụ đề) gọi AI_BASE_URL: trỏ vào mock (có /v1/chat/completions), không kế thừa
      // AI_BASE_URL thật của shell (sẽ gửi request tới proxy thật với khoá mock-only).
      AI_BASE_URL: mock.url.replace(/^ws/, 'http').replace(/\/live$/, ''),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(child, 'exit');
  let started = false;
  child.stdout.on('data', data => { if (data.toString().includes('[web] Sẵn sàng')) started = true; });
  try {
    for (let n = 0; !started && n < 150 && child.exitCode == null; n++) await sleep(100);
    assert.ok(started, 'Cần npm run build trước khi thử production');
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Dịch AI/);
    await api('/api/cabin/config', '', 'GET', undefined, 401);
    const user = await login(userEmail);
    const admin = await login(adminEmail);
    const me = await api('/api/me', user);
    assert.equal(me.user.email, userEmail);
    const app = await fetch(`${base}/app`, { headers: { cookie: user }, redirect: 'manual' });
    assert.equal(app.status, 200);
    assert.match(await app.text(), /Dịch AI/);
    console.log('OK: /, /app, đăng nhập dev, /api/me');
    const config = await api('/api/cabin/config', user);
    assert.equal(config.credit_micro_per_min, 36800);
    assert.deepEqual(config.voices, ['Puck', 'Kore']);
    assert.ok(config.languages.some(([code]) => code === 'zh-Hans'));
    await api('/api/admin/cabin', user, 'GET', undefined, 403);
    await api('/api/admin/cabin', admin, 'PUT', { cabin_max_minutes: 61 }, 400);
    await api('/api/admin/cabin', admin, 'PUT', { cabin_markup: 1.25 });
    try {
      const c = await client(port, user);
      c.send(START);
      const ready = await c.next('ready');
      assert.equal(ready.credit_micro_per_min, 46000);
      c.send(AUDIO);
      assert.equal((await c.next('source')).text, 'Xin chào');
      assert.equal((await c.next('translated')).text, 'Hello');
      assert.ok((await c.next('audio')).data);
      const path = `/api/admin/cabin/sessions/${ready.session_id}`;
      const overview = await api('/api/admin/cabin', admin);
      assert.equal(overview.active[0].email, userEmail);
      assert.equal(overview.active[0].id, ready.session_id);
      await api(path, user, 'DELETE', undefined, 403);
      await api(path, admin, 'DELETE');
      assert.equal((await c.next('ended')).reason, 'admin_ended');
      assert.equal(await c.closed, 1000);
      await api(path, admin, 'DELETE', undefined, 404);
      const history = await api('/api/cabin/sessions?size=1', user);
      assert.equal(history.rows[0].end_reason, 'admin_ended');
      assert.equal(history.total, 1);
      assert.equal((await api('/api/cabin/sessions', admin)).total, 0);
      const { recent, active } = await api('/api/admin/cabin?size=1', admin);
      assert.equal(recent.rows[0].id, ready.session_id);
      assert.equal(active.length, 0);
      console.log('OK: relay, chữ/tiếng, giá, phân quyền, admin dừng, lịch sử');
    } finally {
      await api('/api/admin/cabin', admin, 'PUT', { cabin_markup: 1 });
    }

    const c = await client(port, user);
    c.send(START);
    const ready = await c.next('ready');
    child.kill('SIGTERM');
    const bill = await c.next('ended');
    assert.equal(bill.reason, 'disconnect');
    assert.equal(bill.charged_micro, 6133);
    assert.equal(bill.balance_micro, ready.balance_micro + 30667);
    assert.equal(await c.closed, 1000);
    assert.equal((await exit)[0], 0);
    assert.ok(mock.connections.every(conn => conn.authorized && conn.frames.at(-1).type === 'close'));
    assert.equal(mock.requests, 1);
    console.log('OK: cache dùng chung API/relay, SIGTERM hoàn tiền, đóng sạch và thoát 0');
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
    await mock.close();
  }
}

main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const run = (dir) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'vacuum.js')], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });

test('vacuum.js xoá dấu vết nội dung cũ, giữ dữ liệu còn lại', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vac-'));
  const file = path.join(dir, 'app.db');
  const db = new DatabaseSync(file);
  db.exec("PRAGMA secure_delete = OFF; PRAGMA journal_mode = WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, x TEXT)");
  const ins = db.prepare('INSERT INTO t (x) VALUES (?)');
  for (let i = 0; i < 300; i++) ins.run(`BIMAT-${i} ` + 'a'.repeat(500));
  ins.run('giữ lại');
  db.exec("DELETE FROM t WHERE x LIKE 'BIMAT%'; PRAGMA wal_checkpoint(TRUNCATE)");
  assert.ok(fs.readFileSync(file).includes('BIMAT-'), 'trước khi dọn vẫn còn dấu vết');

  const busy = run(dir); // web/worker còn mở database
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /còn đang chạy/);
  db.close();

  const ok = run(dir);
  assert.equal(ok.status, 0, ok.stderr);
  for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f)).includes('BIMAT-'), f);
  const after = new DatabaseSync(file);
  assert.deepEqual(after.prepare('SELECT x FROM t').all().map(r => r.x), ['giữ lại']);
  assert.equal(after.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  after.close();
  fs.rmSync(dir, { recursive: true });
});

test('vacuum.js trỏ nhầm thư mục thì báo lỗi, không tạo database rỗng', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vac-'));
  assert.equal(run(dir).status, 1);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(dir, { recursive: true });
});

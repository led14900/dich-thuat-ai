/** Một tiến trình web: HTTP của Next và WebSocket Cabin trên cùng cổng. */
const http = require('node:http');
const { once } = require('node:events');
require('./server/env').loadEnv();
const dev = process.argv.includes('--dev');
process.env.NODE_ENV = dev ? 'development' : 'production';
const { CABIN_WS_PATH } = require('./server/cabin/protocol');
const { closeOrphans } = require('./server/cabin/billing');

async function serve(app, port) {
  await app.prepare();

  // Next 15: wrapper getRequestHandler() tự gắn thêm listener 'upgrade' vào lần HTTP
  // đầu tiên. Dùng handler router đã chuẩn bị để mỗi socket chỉ tới đúng một nơi.
  // HMR nằm ở router upgradeHandler, không phải handleUpgrade rỗng của render server.
  const handle = app.requestHandler ?? app.getRequestHandler();
  const upgrade = dev && (app.upgradeHandler ?? app.getUpgradeHandler());
  // Chỉ nạp NextRequest (xác thực WS) sau khi Next đã khởi tạo AsyncLocalStorage.
  const { createRelay } = require('./server/cabin/relay');
  const relay = createRelay({ dev });
  let stopping = false;
  const server = http.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    try {
      if (stopping) return socket.destroy();
      if (req.url.split('?')[0] === CABIN_WS_PATH) relay.upgrade(req, socket, head);
      else if (dev) await upgrade(req, socket, head);
      else socket.destroy();
    } catch { socket.destroy(); }
  });

  // DEV_LOGIN (chỉ chạy được với NEXTAUTH_URL localhost): chỉ nghe loopback, máy khác trong LAN không đăng nhập thử được.
  server.listen(port, require('./server/dev-login').listenHost());
  await once(server, 'listening');
  // Chỉ dọn sau khi chiếm được cổng, tránh đóng phiên của web đang chạy nếu EADDRINUSE.
  closeOrphans();
  if (!dev && process.env.STARTUP_TOKEN) {
    // Trang giới thiệu dựng sẵn lúc build chưa có cài đặt và địa chỉ thật: bỏ đi, lượt mở đầu tiên dựng lại.
    await fetch(`http://127.0.0.1:${server.address().port}/api/internal/refresh-pages`, {
      method: 'POST', headers: { 'x-startup-token': process.env.STARTUP_TOKEN }, signal: AbortSignal.timeout(15000),
    }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); })
      .catch(e => console.error('[web] Chưa làm mới được trang giới thiệu:', e.message));
  }
  console.log(`[web] Sẵn sàng trên cổng ${port}`);

  async function stop() {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 10000).unref();
    try {
      const drained = new Promise(resolve => server.close(resolve));
      await Promise.all([relay.shutdown(), drained]);
      await app.close();
      process.exit(0);
    } catch { process.exit(1); }
  }
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) {
  process.env.STARTUP_TOKEN = require('node:crypto').randomUUID();
  const next = require('next');
  const port = Number(process.env.PORT || (dev ? 3100 : 3000));
  serve(next({ dev, port, dir: __dirname }), port).catch(err => {
    console.error('[web] Không khởi động được máy chủ:', err.code || 'startup_error');
    process.exit(1);
  });
}

module.exports = { serve };

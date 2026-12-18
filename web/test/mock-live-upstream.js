/** ProxyAI giả, chỉ nghe loopback. CLI: node test/mock-live-upstream.js 3211 */
const http = require('node:http');
const { once } = require('node:events');
const { WebSocketServer, WebSocket } = require('ws');

const MODEL = 'google/gemini-live-1';

async function mockLive(port) {
  const mock = {
    models: [{
      id: MODEL, kind: 'conversation', usd_per_minute: 0.0368, thinking_levels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      options: { voices: ['Puck', 'Kore'], languages: ['vi', 'en', 'ja', 'zh-Hans'] },
    }],
    requests: 0, setups: [], connections: [], errors: 0, pauseSetup: false, overlapping: false,
  };
  const server = http.createServer((req, res) => {
    if (req.url !== '/v1/live/models') return res.writeHead(404).end();
    mock.requests++;
    if (mock.modelsError) return res.writeHead(503).end();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: mock.models }));
  });

  const wss = new WebSocketServer({ server, path: '/v1/live', autoPong: false });
  wss.on('connection', (ws, req) => {
    if (wss.clients.size > 1) mock.overlapping = true;
    const conn = {
      ws, frames: [], authorized: req.headers.authorization === `Bearer ${process.env.AI_API_KEY}`,
      send(m) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); },
    };
    mock.connections.push(conn);
    ws.on('ping', data => { if (!mock.ignorePing) ws.pong(data); });
    ws.on('error', () => { mock.errors++; });
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      conn.frames.push(m);
      if (m.type === 'setup') {
        mock.setups.push(m);
        if (mock.rejectSetup) {
          conn.send({ type: 'error', code: 'upstream_error', error: 'Chi tiết phía ProxyAI' });
          ws.close(1011);
        } else if (!mock.pauseSetup) {
          conn.send({ type: 'setup_complete' });
          conn.send({ type: 'session_resumption', resumable: true, session_token: 'token-mock' });
        }
      }
      if (mock.demo && m.type === 'audio') {
        conn.send({ type: 'input_transcription', transcription: { text: 'Xin chào', finished: true } });
        conn.send({ type: 'output_transcription', transcription: { text: 'Hello', finished: true } });
        conn.send({ type: 'media', data: Buffer.alloc(3840).toString('base64') });
        conn.send({ type: 'turn_complete' });
      }
      if (m.type === 'close') ws.close(1000);
    });
  });

  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  mock.url = `ws://127.0.0.1:${server.address().port}/v1/live`;
  mock.close = async () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    await new Promise(resolve => server.close(resolve));
  };
  return mock;
}

if (require.main === module) {
  mockLive(Number(process.argv[2]) || 3211).then(mock => {
    mock.demo = true;
    console.log('Live giả:', mock.url);
  });
}

module.exports = { mockLive, MODEL };

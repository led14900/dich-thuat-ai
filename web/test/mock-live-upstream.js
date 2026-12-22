/** ProxyAI giả, chỉ nghe loopback. CLI: node test/mock-live-upstream.js 3211 */
const http = require('node:http');
const { once } = require('node:events');
const { WebSocketServer, WebSocket } = require('ws');

const MODEL = 'google/gemini-live-1';
const TRANSCRIBE = 'google/gemini-transcribe-live-1';

function body(req) {
  return new Promise(resolve => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => resolve(raw));
  });
}

async function mockLive(port = 0) {
  const mock = {
    models: [{
      id: MODEL, kind: 'conversation', usd_per_minute: 0.0368, thinking_levels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      options: { voices: ['Puck', 'Kore'], languages: ['vi', 'en', 'ja', 'zh-Hans'] },
    }, { id: TRANSCRIBE, kind: 'transcribe', usd_per_minute: 0.0065 }],
    requests: 0, setups: [], connections: [], errors: 0, pauseSetup: false, overlapping: false,
    // Model chữ giả: chats ghi lại các yêu cầu; chatStatus, chatHold, chatReply, chatUsage điều khiển phản hồi.
    chats: [], chatStatus: 200, chatHold: null, chatReply: null, chatUsage: null,
  };
  async function chat(req, res) {
    const request = JSON.parse(await body(req));
    const entry = {
      request, authorized: req.headers.authorization === `Bearer ${process.env.AI_API_KEY}`,
      text: request.messages.at(-1).content.split('Text:\n').at(-1),
    };
    mock.chats.push(entry);
    if (mock.chatHold) await mock.chatHold;
    const status = typeof mock.chatStatus === 'function' ? mock.chatStatus(entry) : mock.chatStatus;
    if (status !== 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 'upstream_error', message: mock.chatError ?? 'Chi tiết phía ProxyAI' } }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: mock.chatReply ? mock.chatReply(entry) : `EN[${entry.text}]` } }],
      usage: mock.chatUsage ?? { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
    }));
  }
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      return chat(req, res).catch(() => res.destroy());
    }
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
        if (mock.rejectField && mock.rejectField in m) {
          conn.send({ type: 'error', code: 'invalid_request', error: 'Trường không dùng được' });
          ws.close(1007);
        } else if (mock.rejectSetup) {
          conn.send({ type: 'error', code: 'upstream_error', error: 'Chi tiết phía ProxyAI' });
          ws.close(1011);
        } else if (!mock.pauseSetup) {
          conn.send({ type: 'setup_complete' });
          conn.send({ type: 'session_resumption', resumable: true, session_token: 'token-mock' });
        }
      }
      if (mock.demo && m.type === 'audio' && conn.frames[0].model === TRANSCRIBE) {
        // Chép lời: bản tạm dài dần rồi bản cuối.
        conn.send({ type: 'interim_input_transcription', transcription: { text: 'Xin chào các bạn' } });
        conn.send({ type: 'input_transcription', transcription: { text: 'Xin chào các bạn.', finished: true } });
      } else if (mock.demo && m.type === 'audio') {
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

module.exports = { mockLive, MODEL, TRANSCRIBE };

const { once, EventEmitter } = require('node:events');
const WebSocket = require('ws');
const { encode } = require('next-auth/jwt');
const { CABIN_WS_PATH } = require('../server/cabin/protocol');

const START = { type: 'start', v: 1, mode: 'translate', source: 'mic', target_lang: 'en' };
const AUDIO = { type: 'audio', data: Buffer.alloc(2560).toString('base64') };

async function cookie(email) {
  const token = await encode({ token: { email }, secret: process.env.NEXTAUTH_SECRET });
  return `next-auth.session-token=${token}`;
}

async function client(port, sessionCookie, origin = process.env.NEXTAUTH_URL) {
  const headers = sessionCookie ? { Cookie: sessionCookie } : {};
  const ws = new WebSocket(`ws://127.0.0.1:${port}${CABIN_WS_PATH}`, { origin, headers });
  const frames = [];
  const events = new EventEmitter();
  ws.on('message', raw => {
    frames.push(JSON.parse(raw));
    events.emit('frame');
  });
  const closed = once(ws, 'close').then(([code]) => code);
  const send = frame => ws.send(JSON.stringify(frame));
  async function next(type, match = () => true) {
    const signal = AbortSignal.timeout(4000);
    for (;;) {
      const index = frames.findIndex(m => m.type === type && match(m));
      if (index >= 0) return frames.splice(index, 1)[0];
      try { await once(events, 'frame', { signal }); } catch {
        throw new Error(`Thiếu ${type}; đã nhận: ${frames.map(m => m.code || m.type).join(', ')}`);
      }
    }
  }
  await once(ws, 'open');
  return { ws, closed, send, next, frames };
}

module.exports = { client, cookie, START, AUDIO };

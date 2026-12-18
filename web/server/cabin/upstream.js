/**
 * Một kết nối Live tại một thời điểm. Chỉ hẹn lần mở tiếp theo từ sự kiện
 * close của socket cũ: dùng lại token khi socket cũ còn mở gây session_in_use.
 */
const WebSocket = require('ws');
const { liveUrl, authHeaders } = require('./live-models');
const { CABIN_AUDIO_IN_RATE } = require('./protocol');

const BACKOFF = [1000, 2000, 4000];
const MAX_PCM = 5 * CABIN_AUDIO_IN_RATE * 2;

// fallback: setup tối giản, dùng một lần nếu nhà cung cấp từ chối setup đầu (1007) trước khi phiên từng chạy.
function liveConnection(setup, { guard, ready, receive, reconnecting, failed, clock, fallback = null }) {
  let socket, timer, token, everReady = false;
  let connected = false, stopped = false, awaitingPong = false, retries = 0;
  const pending = [];
  let bytes = 0;

  function send(frame) {
    if (socket.bufferedAmount > 1024 * 1024) throw new Error('Nghẽn kết nối Live');
    socket.send(JSON.stringify(frame));
  }

  function input(frame, size = 0) {
    if (connected && socket.readyState === WebSocket.OPEN) return send(frame);
    // Không tích luỹ các dấu media_end liên tiếp khi micro tắt.
    if (!size && pending.at(-1)?.size === 0) return;
    pending.push({ frame, size });
    bytes += size;
    while (bytes > MAX_PCM) bytes -= pending.shift().size;
  }

  function closeSocket() {
    connected = false;
    if (!socket) return;
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'close' }));
      socket.close(1000);
    } else if (socket.readyState === WebSocket.CONNECTING) {
      socket.terminate();
    }
  }

  function close() {
    stopped = true;
    clock.clearTimeout(timer);
    pending.length = 0;
    if (!socket || socket.readyState === WebSocket.CLOSED) return;
    const drained = new Promise(resolve => socket.once('close', resolve));
    closeSocket();
    return drained;
  }

  function connect() {
    if (stopped) return;
    const ws = socket = new WebSocket(liveUrl(), {
      headers: authHeaders(), handshakeTimeout: 10000, closeTimeout: 1500,
      perMessageDeflate: false, maxPayload: 8 * 1024 * 1024,
    });
    let goAway = false, errored = false, inUse = false;
    awaitingPong = false;
    ws.on('pong', guard(() => { awaitingPong = false; }));
    ws.on('error', guard(() => {
      // ws luôn phát close sau lỗi (kể cả lỗi bắt tay). Không chuyển tiếp err.message.
      errored = true;
    }));
    ws.on('open', guard(() => {
      timer = clock.setTimeout(guard(() => ws.terminate()), 10000);
      send(token ? { ...setup, session_token: token } : setup);
    }));
    ws.on('message', guard(raw => {
      if (ws !== socket || ws.readyState !== WebSocket.OPEN || goAway || errored) return;
      const m = JSON.parse(raw);
      switch (m.type) {
        case 'session_resumption':
          if (m.resumable !== false && typeof m.session_token === 'string' && m.session_token) token = m.session_token;
          break;
        case 'setup_complete':
          if (connected) return;
          clock.clearTimeout(timer);
          connected = true;
          everReady = true;
          ready(retries > 0);
          retries = 0;
          if (stopped) return;
          for (const item of pending) send(item.frame);
          pending.length = 0;
          bytes = 0;
          break;
        case 'go_away':
          goAway = true;
          if (!retries) reconnecting();
          closeSocket();
          break;
        case 'error':
          // ProxyAI gửi error trước mã đóng. Chờ mã thật (1011 có thể nối lại).
          // Nối lại bằng token có lúc báo phiên cũ vẫn đang mở: mở phiên mới, bỏ token.
          inUse = m.code === 'session_in_use' || /already connected/i.test(String(m.error ?? m.message ?? ''));
          if (inUse) token = null;
          errored = true;
          connected = false;
          clock.clearTimeout(timer);
          timer = clock.setTimeout(guard(() => ws.terminate()), 1500);
          break;
        default:
          if (connected) receive(m);
      }
    }));
    ws.on('close', guard(code => {
      if (ws !== socket || stopped) return;
      clock.clearTimeout(timer);
      socket = null;
      connected = false;
      // Không thử lại lỗi cấu hình, khoá hoặc kích thước khung với cùng setup.
      const permanent = [1007, 1008, 1009].includes(code) && !inUse;
      if (code === 1007 && fallback && !everReady && !inUse) {
        setup = fallback;
        fallback = null;
        token = null;
        return connect();
      }
      if (permanent || retries >= BACKOFF.length) return failed();
      if (!goAway && !inUse && code !== 1011 && !retries) return failed();
      if (!goAway && !retries) reconnecting();
      timer = clock.setTimeout(guard(connect), BACKOFF[retries++]);
    }));
  }

  function ping() {
    if (socket?.readyState !== WebSocket.OPEN) return;
    // TCP có thể mất đường truyền mà chưa báo close. Không tiếp tục thu phút mới.
    if (awaitingPong) return socket.terminate();
    awaitingPong = true;
    socket.ping();
  }

  return { connect, input, close, ping };
}

module.exports = { liveConnection };

const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { WebSocket, WebSocketServer } = require('ws');
const {
  CABIN_AUDIO_IN_RATE, CABIN_MAX_AUDIO_FRAME_B64, C2S, S2C, CABIN_ERRORS: E,
} = require('./protocol');
const { cabinUser } = require('./auth');
const { cabinSettings } = require('./settings');
const { liveModels, quote, quoteTab } = require('./live-models');
const { validStart, makeSetup, makeTranscribeSetup, audioBytes, transcripts, TARGET } = require('./frames');
const { subtitles } = require('./subtitles');
const { createTranslator } = require('./translator');
const { liveConnection } = require('./upstream');
const { reserve, release } = require('./sessions');
const { account, prepay, settle, markSeconds, MARK_SECONDS } = require('./billing');
const { getDb } = require('../db');
const { reservedMicro } = require('../billing');

const MESSAGES = {
  [E.UNAUTHORIZED]: 'Bạn cần đăng nhập bằng tài khoản đang hoạt động.',
  [E.DISABLED]: 'Dịch Cabin đang tạm tắt.',
  [E.INSUFFICIENT_CREDIT]: 'Bạn không đủ credit cho phút tiếp theo. Vui lòng nạp thêm credit.',
  [E.BUSY]: 'Đã đạt giới hạn phiên Dịch Cabin đang chạy. Bạn hãy thử lại sau.',
  [E.INVALID]: 'Dữ liệu hoặc lựa chọn Dịch Cabin không hợp lệ.',
  [E.TOO_LONG]: 'Đã hết thời lượng tối đa của phiên.',
  [E.UPSTREAM]: 'Kết nối dịch trực tiếp gặp sự cố. Bạn hãy thử lại sau.',
  [E.IDLE]: 'Phiên đã dừng vì không nhận được âm thanh.',
  [E.ADMIN_ENDED]: 'Quản trị viên đã dừng phiên này.',
};

// Người dùng bấm dừng: chờ chừng này cho các đoạn phụ đề cuối dịch xong (client chờ ended tối đa ~5 giây).
const DRAIN_MS = 3500;

/** 18800 micro → "0,0188": cùng cách hiện giá (4 số lẻ) như trang Cabin. */
function price4(micro) {
  return (micro / 1e6).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

const realClock = { now: () => performance.now(), setTimeout, clearTimeout };

function session(client, req, dev, clock) {
  const id = randomUUID();
  let userId, settings, live, info;
  let ended = false, starting = false, warned = false, awaitingPong = false;
  let started, lastAudio, balance = 0, paid = 0, marked = 0;
  let startTimer, heartbeat, ticker, drained;
  const frameTimes = [];
  let text;

  function guard(fn) {
    return (...args) => {
      if (ended) return;
      try { fn(...args); } catch { end(E.UPSTREAM); }
    };
  }

  function send(frame) {
    if (client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount > 1024 * 1024) throw new Error('Nghẽn kết nối khách');
    client.send(JSON.stringify(frame));
  }

  function seconds() {
    if (!paid) return 0;
    // Không đội tiền sang khối kế tiếp chỉ vì timer idle chạy trễ vài ms.
    const cutoff = Math.min(clock.now(), lastAudio + settings.cabin_idle_seconds * 1000);
    return Math.min(paid * 60, Math.max(1, Math.ceil((cutoff - started) / 1000)));
  }

  // Chốt tiền lỗi (DB bận, khoá...): thử lại sau 1, 5 rồi 30 giây. settle không hoàn trùng nhờ ended_at
  // và ref hoàn tiền duy nhất, nên thử lại an toàn.
  function retrySettle(secs, reason, delays = [1000, 5000, 30000]) {
    if (!delays.length) return;
    const timer = clock.setTimeout(() => {
      try {
        settle(id, secs, reason);
      } catch {
        console.error('[cabin]', id, userId, 'settlement_error');
        retrySettle(secs, reason, delays.slice(1));
      }
    }, delays[0]);
    timer?.unref?.();
  }

  // Cùng một lối ra cho stop, close, lỗi, hết tiền, quản trị và SIGTERM.
  // detail: trường thêm cho khung error (vd. giá mới khi quote_changed), có thể kèm message riêng.
  function end(reason, detail = null) {
    if (ended) return;
    ended = true;
    clock.clearTimeout(startTimer);
    clock.clearTimeout(ticker);
    clock.clearTimeout(heartbeat);
    release(id);
    try { drained = live?.close(); } catch { /* vẫn phải chốt tiền */ }
    let bill = { seconds: 0, charged_micro: 0, balance_micro: balance };
    if (paid) {
      const secs = seconds();
      try {
        bill = settle(id, secs, reason);
      } catch {
        // Không gửi chi tiết lỗi DB hay nội dung frame vào log.
        console.error('[cabin]', id, userId, 'settlement_error');
        retrySettle(secs, reason);
        reason = E.UPSTREAM;
        bill = { seconds: secs, charged_micro: paid * info.price, balance_micro: balance };
      }
    }
    const finish = () => {
      try {
        if (MESSAGES[reason] || detail?.message) {
          send({ type: S2C.ERROR, code: reason, message: MESSAGES[reason], ...detail });
        }
        send({ type: S2C.ENDED, ...bill, reason });
        // Lúc xác thực socket còn pause; phải đọc được phản hồi close (1008).
        if (client.isPaused) client.resume();
        client.close(reason === E.UNAUTHORIZED ? 1008 : 1000);
      } catch { client.terminate(); }
    };
    // Tiền đã chốt ở trên. Người dùng tự dừng thì chờ thêm chút cho các đoạn cuối dịch xong.
    let waiting = null;
    try {
      text?.flush();
      waiting = reason === 'user' ? text?.drain?.(DRAIN_MS) : null;
      if (!waiting) text?.close?.();
    } catch { /* vẫn phải báo ended */ }
    if (waiting) waiting.then(finish, finish);
    else finish();
  }

  function ping() {
    if (awaitingPong) return end('disconnect');
    awaitingPong = true;
    client.ping();
    live?.ping();
    heartbeat = clock.setTimeout(guard(ping), 25000);
  }

  function charge() {
    const result = prepay(info, paid + 1);
    balance = result.balance ?? 0;
    if (result.error) return end(result.error);
    paid++;
  }

  function status(elapsed) {
    const minutesLeft = Math.ceil(paid - elapsed / 60000) + Math.max(0, Math.floor(balance / info.price));
    send({
      type: S2C.BILLING, seconds: Math.floor(elapsed / 1000), charged_micro: paid * info.price,
      balance_micro: balance, minutes_left: minutesLeft,
    });
    if (!warned && minutesLeft <= 1) send({ type: S2C.LOW_BALANCE, minutes_left: minutesLeft });
    warned = minutesLeft <= 1;
  }

  // Kiểm tra cả hai chiều trước khi chuyển âm thanh: không chờ timer nếu event loop trễ.
  function checkTime(tick = false) {
    const now = clock.now();
    const elapsed = now - started;
    if (elapsed >= settings.cabin_max_minutes * 60000) return end(E.TOO_LONG);
    if (now - lastAudio >= settings.cabin_idle_seconds * 1000) return end(E.IDLE);
    const previous = paid;
    while (!ended && elapsed >= paid * 60000) charge();
    if (ended) return false;
    if (tick && previous === paid) {
      const user = account(userId);
      if (!user || user.is_blocked) return end(E.UNAUTHORIZED);
      balance = user.balance_micro;
    }
    if (tick || previous !== paid) status(elapsed);
    return true;
  }

  function tick() {
    if (!checkTime(true)) return;
    const secs = seconds();
    if (secs - marked >= MARK_SECONDS) {
      marked = secs;
      // Chỉ để hoàn tiền khi máy chủ tắt đột ngột: DB bận thì bỏ qua, lần sau ghi tiếp.
      try { markSeconds(id, secs); } catch { /* bỏ qua */ }
    }
    const now = clock.now();
    const next = Math.min(started + paid * 60000, lastAudio + settings.cabin_idle_seconds * 1000, now + 1000);
    ticker = clock.setTimeout(guard(tick), Math.max(1, Math.ceil(next - now)));
  }

  function ready(resumed) {
    if (client.readyState !== WebSocket.OPEN) return end('disconnect');
    if (!paid) {
      started = lastAudio = clock.now();
      charge();
      if (ended) return;
      send({
        type: S2C.READY, session_id: id, credit_micro_per_min: info.price, balance_micro: balance,
        max_minutes: Number(settings.cabin_max_minutes), pipeline: info.pipeline, viewer_id: userId,
      });
      tick();
    } else if (!checkTime()) return;
    if (resumed) send({ type: S2C.RESUMED });
  }

  function open(m, models) {
    settings = cabinSettings();
    if (settings.cabin_enabled !== '1') return end(E.DISABLED);
    // Âm thanh tab: phụ đề trực tiếp (chép lời + dịch chữ) nếu đã cấu hình đủ giá; không thì như micro.
    const tab = m.source === 'tab' ? quoteTab(models, settings) : null;
    const offer = tab ?? quote(models, settings);
    if (!offer) return end(E.UPSTREAM);
    // Giá hoặc kiểu phiên đã đổi so với lúc trình duyệt hiện cho người dùng: báo giá mới, chưa trừ tiền.
    // Người dùng chọn phụ đề mà giá phụ đề không còn thì cũng báo, không tự chuyển sang kiểu giọng đọc.
    const pipeline = tab ? 'subtitle' : 'voice';
    const shownPrice = m.credit_micro_per_min, shownPipeline = m.pipeline;
    if ((shownPrice !== undefined && shownPrice !== offer.credit_micro_per_min) ||
        (shownPipeline !== undefined && shownPipeline !== pipeline)) {
      const what = shownPipeline === 'subtitle' && pipeline !== 'subtitle'
        ? 'Phụ đề trực tiếp cho âm thanh tab đang tạm ngừng, âm thanh tab sẽ dịch kiểu giọng đọc'
        : 'Giá Dịch Cabin đã đổi';
      return end(E.QUOTE_CHANGED, {
        message: `${what}: ${price4(offer.credit_micro_per_min)} credit mỗi phút. Phiên chưa bắt đầu và chưa trừ credit. Bạn hãy xem lại rồi bấm Bắt đầu dịch.`,
        credit_micro_per_min: offer.credit_micro_per_min, pipeline,
      });
    }
    const model = tab ? `${tab.model}+${tab.text_model}` : settings.cabin_model;
    const [setup, fallback] = (tab ? makeTranscribeSetup(m, tab.model) : makeSetup(m, model, offer)) ?? [];
    if (!setup) return end(E.INVALID);
    const user = account(userId);
    if (!user || user.is_blocked) return end(E.UNAUTHORIZED);
    balance = user.balance_micro;
    const price = offer.credit_micro_per_min;
    if (balance < price) return end(E.INSUFFICIENT_CREDIT);
    if (balance - reservedMicro(getDb(), userId) < price) {
      return end(E.INSUFFICIENT_CREDIT, { message: 'Số dư đang giữ cho tài liệu hoặc video chờ và đang chạy. Hãy đợi xong bớt hoặc nạp thêm credit.' });
    }
    if (!reserve(id, userId, settings, end, seconds)) return end(E.BUSY);
    info = {
      id, userId, price, model, mode: m.mode, source: m.source, target_lang: m.target_lang,
      pipeline,
    };
    text = tab ? subtitles(send, {
      clock,
      translate: createTranslator({ model: tab.text_model, language: TARGET[m.target_lang][0] }),
      // Phần token chữ đã thu tiền: mỗi phút trả trước mở thêm một phần.
      allowance: () => ({ input: paid * tab.tokens.input, output: paid * tab.tokens.output }),
      failed: () => end(E.UPSTREAM),
      // Chỉ ghi mã, không ghi nội dung lời nói hay lỗi của nhà cung cấp.
      warn: code => console.error('[cabin]', id, userId, code),
    }) : transcripts(send);
    live = liveConnection(setup, {
      guard, clock, ready, fallback, receive: frame => { if (checkTime()) text.receive(frame); },
      reconnecting: () => {
        // Phiên chép lời mới bắt đầu lại từ đầu: chốt phần đang nghe dở.
        text.reset?.();
        send({ type: S2C.RECONNECTING });
      },
      failed: () => end(E.UPSTREAM),
    });
    live.connect();
  }

  function message(raw, binary) {
    const now = clock.now();
    while (frameTimes.length && now - frameTimes[0] >= 1000) frameTimes.shift();
    if (binary || frameTimes.length >= 50) return end(E.INVALID);
    frameTimes.push(now);
    let m;
    try { m = JSON.parse(raw); } catch { return end(E.INVALID); }
    switch (m?.type) {
      case C2S.PING: return send({ type: S2C.PONG });
      case C2S.STOP: return end('user');
      case C2S.START:
        if (starting || !validStart(m)) return end(E.INVALID);
        starting = true;
        clock.clearTimeout(startTimer);
        if (cabinSettings().cabin_enabled !== '1') return end(E.DISABLED);
        liveModels().then(guard(models => open(m, models))).catch(() => end(E.UPSTREAM));
        return;
      case C2S.AUDIO: {
        const size = audioBytes(m.data);
        if (!paid || !size) return end(E.INVALID);
        if (!checkTime()) return;
        lastAudio = now;
        live.input({ type: 'audio', mime_type: `audio/pcm;rate=${CABIN_AUDIO_IN_RATE}`, data: m.data }, size);
        return;
      }
      case C2S.MEDIA_END:
        if (!paid) return end(E.INVALID);
        if (checkTime()) live.input({ type: 'media_end' });
        return;
      default: return end(E.INVALID);
    }
  }

  client.on('error', guard(err => end(err.code?.startsWith('WS_ERR_') ? E.INVALID : 'disconnect')));
  client.on('close', guard(() => end('disconnect')));
  client.on('pong', guard(() => { awaitingPong = false; }));
  // Không mất start nếu client gửi ngay lúc open và getToken chưa giải mã xong.
  client.pause();
  startTimer = clock.setTimeout(guard(() => end(E.INVALID)), 10000);
  cabinUser(req, dev).then(guard(user => {
    if (!user) return end(E.UNAUTHORIZED);
    userId = user.id;
    balance = user.balance_micro;
    heartbeat = clock.setTimeout(guard(ping), 25000);
    client.on('message', guard(message));
    client.resume();
  })).catch(() => end(E.UNAUTHORIZED));

  // Chỉ shutdown cần chờ bắt tay đóng phía Live; chốt tiền vẫn đồng bộ.
  return function shutdown() {
    end('disconnect');
    return drained;
  };
}

function createRelay({ dev = false, clock = realClock } = {}) {
  const wss = new WebSocketServer({
    noServer: true, perMessageDeflate: false, maxPayload: CABIN_MAX_AUDIO_FRAME_B64 + 1024, closeTimeout: 2000,
  });
  const clients = new Map();
  let stopping = false;

  function upgrade(req, socket, head) {
    if (stopping) return socket.destroy();
    try {
      wss.handleUpgrade(req, socket, head, ws => {
        clients.set(ws, session(ws, req, dev, clock));
        ws.once('close', () => clients.delete(ws));
      });
    } catch { socket.destroy(); }
  }

  function shutdown() {
    stopping = true;
    const upstreams = Array.from(clients.values(), shutdownSession => shutdownSession());
    return Promise.all([...upstreams, new Promise(resolve => wss.close(resolve))]);
  }

  return { upgrade, shutdown };
}

module.exports = { createRelay };

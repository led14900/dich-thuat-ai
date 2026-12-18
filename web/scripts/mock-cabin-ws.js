#!/usr/bin/env node
/**
 * Máy chủ giả (mock) cho Dịch Cabin trực tiếp: phục vụ CẢ WebSocket theo giao thức
 * web/server/cabin/protocol.js LẪN các REST API của mục 7A (config, sessions, admin/cabin).
 *
 * Dùng khi phát triển giao diện và chạy kiểm thử Playwright mà chưa cần relay/ProxyAI thật.
 *
 * Tham số dòng lệnh:
 *   --port 3260                 Cổng lắng nghe (mặc định 3260 hoặc MOCK_CABIN_PORT)
 *   --scenario normal           normal | reconnect | low_balance | insufficient_credit | no_credit | disabled | upstream | interrupted
 *   --billing-ms 10000          Chu kỳ gửi khung billing (ms, mặc định 10 giây)
 *   --step-ms 550               Nhịp gửi chữ chạy dần (ms)
 *   --balance 250000            Số dư ban đầu tính bằng micro-credit (mặc định 0,25 credit)
 *   --price 36800               Đơn giá micro-credit / phút (mặc định 36800 = $0.0368/phút)
 *   --reconnect-ms 0            Nếu > 0: tự gửi reconnecting sau N ms rồi resumed sau 1200 ms
 *   --low-balance-ms 0          Nếu > 0: gửi low_balance sau N ms
 *   --exhaust-ms 0              Nếu > 0: kết thúc vì insufficient_credit sau N ms
 */
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const {
  CABIN_WS_PATH,
  CABIN_PROTOCOL_VERSION,
  CABIN_SOURCES,
  CABIN_LANGUAGES,
  CABIN_AUDIO_OUT_RATE,
  CABIN_MAX_AUDIO_FRAME_B64,
  C2S,
  S2C,
  CABIN_ERRORS,
} = require('../server/cabin/protocol');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      out[a.slice(2)] = argv[++i];
    } else {
      out[a.slice(2)] = '1';
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || process.env.MOCK_CABIN_PORT || 3260);

const VOICES = ['Puck', 'Kore', 'Zephyr', 'Aoede', 'Charon', 'Fenrir', 'Leda', 'Orus'];

const LIVE_MODELS = [
  {
    id: 'google/gemini-4-live-translate',
    kind: 'translate',
    status: 'STABLE',
    usd_per_minute: 0.0368,
    options: { voices: VOICES, languages: CABIN_LANGUAGES.map(([code]) => code) },
  },
  {
    id: 'google/gemini-3.5-live-translate-preview',
    kind: 'translate',
    status: 'UNSTABLE',
    usd_per_minute: 0.0368,
    options: { voices: [], languages: CABIN_LANGUAGES.map(([code]) => code) },
  },
  {
    id: 'google/gemini-transcribe-live-1',
    kind: 'transcribe',
    status: 'STABLE',
    usd_per_minute: 0.0065,
    options: { voices: [], languages: ['vi', 'en', 'zh-Hans', 'ja', 'ko'] },
  },
  {
    id: 'google/gemini-live-1',
    kind: 'conversation',
    status: 'STABLE',
    usd_per_minute: 0.0225,
    options: { voices: VOICES },
  },
];

// Trạng thái dùng chung trong bộ nhớ của mock server (có thể chỉnh qua admin API hoặc /__mock/config).
const state = {
  scenario: args.scenario || 'normal',
  billingMs: Math.max(500, Number(args['billing-ms'] || 10000)),
  stepMs: Math.max(120, Number(args['step-ms'] || 550)),
  balanceMicro: Number(args.balance ?? 250000),
  basePriceMicro: Number(args.price ?? 36800),
  reconnectMs: Number(args['reconnect-ms'] || 0),
  lowBalanceMs: Number(args['low-balance-ms'] || 0),
  exhaustMs: Number(args['exhaust-ms'] || 0),
  audioFramesReceived: 0,
  settings: {
    cabin_enabled: args.scenario === 'disabled' ? '0' : '1',
    cabin_model: 'google/gemini-4-live-translate',
    cabin_markup: '1',
    cabin_max_minutes: '60',
    cabin_max_sessions: '3',
    cabin_max_sessions_per_user: '1',
    cabin_idle_seconds: '120',
  },
  /** Map<sessionId, { meta, ws, forceStop }> */
  activeSessions: new Map(),
  /** Mảng lịch sử phiên đã kết thúc (mới nhất ở đầu). */
  recentSessions: [
    {
      id: 'cab_seed_001',
      user_id: 1,
      email: 'khach@example.com',
      mode: 'translate',
      source: 'mic',
      model: 'google/gemini-4-live-translate',
      target_lang: 'en',
      started_at: new Date(Date.now() - 3600_000 * 3).toISOString(),
      ended_at: new Date(Date.now() - 3600_000 * 3 + 185_000).toISOString(),
      seconds: 185,
      charged_micro: 116533,
      credit_micro_per_min: 36800,
      end_reason: 'user',
    },
    {
      id: 'cab_seed_002',
      user_id: 2,
      email: 'hoithao@example.com',
      mode: 'translate',
      source: 'tab',
      model: 'google/gemini-4-live-translate',
      target_lang: 'ja',
      started_at: new Date(Date.now() - 3600_000 * 26).toISOString(),
      ended_at: new Date(Date.now() - 3600_000 * 26 + 420_000).toISOString(),
      seconds: 420,
      charged_micro: 257600,
      credit_micro_per_min: 36800,
      end_reason: 'user',
    },
  ],
};

// Có sẵn một phiên giả lập đang chạy tuỳ chọn (khi khởi động kèm --seed-active) để tiện xem tab Admin ngay.
if (args['seed-active']) {
  state.activeSessions.set('cab_live_demo', {
    meta: {
      id: 'cab_live_demo',
      user_id: 2,
      email: 'hoithao@example.com',
      mode: 'translate',
      source: 'tab',
      model: state.settings.cabin_model,
      target_lang: 'en',
      started_at: new Date(Date.now() - 45_000).toISOString(),
      seconds: 45,
      charged_micro: 36800,
      credit_micro_per_min: 36800,
    },
    ws: null,
    forceStop: null,
  });
}

function currentPricePerMin() {
  const m = LIVE_MODELS.find(x => x.id === state.settings.cabin_model);
  const usd = m ? m.usd_per_minute : state.basePriceMicro / 1e6;
  const markup = Math.max(0.1, Number(state.settings.cabin_markup) || 1);
  return Math.round(usd * markup * 1e6);
}

/** Tạo một đoạn PCM16 mono 24 kHz dạng sóng sin êm (có fade đầu/cuối tránh tiếng tách). */
function makeSinePcm24kBase64(freqHz = 440, durationMs = 140, amplitude = 0.16) {
  const count = Math.floor((CABIN_AUDIO_OUT_RATE * durationMs) / 1000);
  const pcm = new Int16Array(count);
  const fade = Math.min(240, Math.floor(count / 4));
  for (let i = 0; i < count; i++) {
    let env = 1;
    if (i < fade) env = i / fade;
    else if (i > count - fade) env = (count - i) / fade;
    const v = Math.sin((2 * Math.PI * freqHz * i) / CABIN_AUDIO_OUT_RATE) * amplitude * env;
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  }
  return Buffer.from(pcm.buffer).toString('base64');
}

const SAMPLE_AUDIO_A = makeSinePcm24kBase64(440, 140, 0.14);
const SAMPLE_AUDIO_B = makeSinePcm24kBase64(523.25, 140, 0.14);

/** Các đoạn thoại mẫu theo ngôn ngữ đích để kiểm thử chữ chạy dần. */
function sampleTurnsFor(lang) {
  const translations = {
    en: [
      'Good morning everyone, welcome to today’s product briefing.',
      'We are launching live cabin translation right inside the web browser.',
      'All transcripts stay privately on your browser and can be exported anytime.',
      'Thank you for joining, please feel free to ask any questions.',
    ],
    ja: [
      '皆様おはようございます。本日の製品説明会へようこそ。',
      'ブラウザ上でリアルタイム通訳機能を公開いたします。',
      '文字起こしはお使いのブラウザにのみ保存され、いつでも書き出せます。',
      'ご参加ありがとうございます。ご質問があればお知らせください。',
    ],
    vi: [
      'Chào buổi sáng mọi người, chào mừng bạn đến với buổi giới thiệu hôm nay.',
      'Chúng tôi ra mắt tính năng dịch cabin trực tiếp ngay trên trình duyệt web.',
      'Toàn bộ bản ghi được lưu riêng trong trình duyệt của bạn và tải về bất cứ lúc nào.',
      'Cảm ơn bạn đã tham dự, xin mời đặt câu hỏi.',
    ],
  };
  const sources = [
    'Chào buổi sáng mọi người, chào mừng đến với buổi giới thiệu sản phẩm hôm nay.',
    'Chúng tôi ra mắt tính năng dịch cabin trực tiếp ngay trên trình duyệt web.',
    'Toàn bộ bản ghi được lưu riêng trên trình duyệt của bạn và có thể tải về bất cứ lúc nào.',
    'Cảm ơn mọi người đã tham dự, xin mời đặt câu hỏi nếu có.',
  ];
  const dest = translations[lang] || translations.en.map((t) => `[${lang}] ${t}`);
  return sources.map((src, idx) => ({
    src,
    dst: dest[idx],
    audio: idx % 2 === 0 ? SAMPLE_AUDIO_A : SAMPLE_AUDIO_B,
  }));
}

/** Tách một câu thành các phần cộng dồn (partial → final) giống transcription thật. */
function progressiveSteps(sentence) {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return [sentence];
  const p1 = Math.max(1, Math.floor(words.length / 3));
  const p2 = Math.max(p1 + 1, Math.floor((words.length * 2) / 3));
  return [
    words.slice(0, p1).join(' '),
    words.slice(0, p2).join(' '),
    sentence,
  ];
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) reject(new Error('Body quá lớn'));
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON không hợp lệ')); }
    });
    req.on('error', reject);
  });
}

function paginate(list, url) {
  const size = Math.min(100, Math.max(1, parseInt(url.searchParams.get('size'), 10) || 20));
  const page = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
  const start = (page - 1) * size;
  return {
    rows: list.slice(start, start + size),
    total: list.length,
    page,
    size,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      });
      return res.end();
    }

    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    const pathname = url.pathname;

    // 1. Cấu hình cho người dùng
    if (req.method === 'GET' && pathname === '/api/cabin/config') {
      return sendJson(res, 200, {
        enabled: state.settings.cabin_enabled === '1',
        languages: CABIN_LANGUAGES,
        voices: VOICES,
        credit_micro_per_min: currentPricePerMin(),
        balance_micro: state.balanceMicro,
        max_minutes: Number(state.settings.cabin_max_minutes) || 60,
      });
    }

    // 2. Lịch sử phiên của người dùng
    if (req.method === 'GET' && pathname === '/api/cabin/sessions') {
      const pg = paginate(state.recentSessions, url);
      return sendJson(res, 200, {
        sessions: pg.rows,
        total: pg.total,
        page: pg.page,
        size: pg.size,
      });
    }

    // 3. Quản trị Cabin: GET
    if (req.method === 'GET' && pathname === '/api/admin/cabin') {
      const active = [...state.activeSessions.values()].map(({ meta }) => ({
        ...meta,
        seconds: meta.startedMs ? Math.max(meta.seconds, Math.floor((Date.now() - meta.startedMs) / 1000)) : meta.seconds,
      }));
      const recent = paginate(state.recentSessions, url);
      return sendJson(res, 200, {
        settings: { ...state.settings },
        models: LIVE_MODELS,
        active,
        recent,
      });
    }

    // 4. Quản trị Cabin: PUT settings
    if (req.method === 'PUT' && pathname === '/api/admin/cabin') {
      const body = await readBody(req);
      const patch = body?.settings && typeof body.settings === 'object' ? body.settings : body;
      const allowed = [
        'cabin_enabled',
        'cabin_model',
        'cabin_markup',
        'cabin_max_minutes',
        'cabin_max_sessions',
        'cabin_max_sessions_per_user',
        'cabin_idle_seconds',
      ];
      for (const k of allowed) {
        if (patch[k] !== undefined && patch[k] !== null) {
          state.settings[k] = String(patch[k]);
        }
      }
      return sendJson(res, 200, { ok: true, settings: { ...state.settings } });
    }

    // 5. Quản trị Cabin: DELETE dừng phiên đang chạy
    const delMatch = pathname.match(/^\/api\/admin\/cabin\/sessions\/([^/]+)$/);
    if (req.method === 'DELETE' && delMatch) {
      const id = decodeURIComponent(delMatch[1]);
      const entry = state.activeSessions.get(id);
      if (!entry) return sendJson(res, 404, { error: 'Không tìm thấy phiên đang chạy.' });
      if (entry.forceStop) {
        entry.forceStop(CABIN_ERRORS.ADMIN_ENDED, 'Quản trị viên đã dừng phiên dịch này.');
      } else {
        state.activeSessions.delete(id);
        state.recentSessions.unshift({
          ...entry.meta,
          ended_at: new Date().toISOString(),
          end_reason: CABIN_ERRORS.ADMIN_ENDED,
        });
      }
      return sendJson(res, 200, { ok: true, id });
    }

    // 6. Endpoint điều khiển dành riêng cho script kiểm thử tự động
    if (req.method === 'GET' && pathname === '/__mock/health') {
      return sendJson(res, 200, {
        ok: true,
        scenario: state.scenario,
        balanceMicro: state.balanceMicro,
        audioFramesReceived: state.audioFramesReceived,
        activeCount: state.activeSessions.size,
      });
    }
    if (req.method === 'POST' && pathname === '/__mock/config') {
      const body = await readBody(req);
      if (body.scenario !== undefined) state.scenario = String(body.scenario);
      if (body.balanceMicro !== undefined) state.balanceMicro = Number(body.balanceMicro);
      if (body.billingMs !== undefined) state.billingMs = Math.max(500, Number(body.billingMs));
      if (body.stepMs !== undefined) state.stepMs = Math.max(80, Number(body.stepMs));
      if (body.reconnectMs !== undefined) state.reconnectMs = Number(body.reconnectMs);
      if (body.lowBalanceMs !== undefined) state.lowBalanceMs = Number(body.lowBalanceMs);
      if (body.exhaustMs !== undefined) state.exhaustMs = Number(body.exhaustMs);
      if (body.enabled !== undefined) state.settings.cabin_enabled = body.enabled ? '1' : '0';
      if (body.resetStats) state.audioFramesReceived = 0;
      if (body.seedActive && !state.activeSessions.has('cab_live_demo')) {
        state.activeSessions.set('cab_live_demo', {
          meta: {
            id: 'cab_live_demo',
            user_id: 2,
            email: 'hoithao@example.com',
            mode: 'translate',
            source: 'tab',
            model: state.settings.cabin_model,
            target_lang: 'en',
            started_at: new Date(Date.now() - 45_000).toISOString(),
            seconds: 45,
            charged_micro: 36800,
            credit_micro_per_min: currentPricePerMin(),
          },
          ws: null,
          forceStop: null,
        });
      }
      return sendJson(res, 200, { ok: true, scenario: state.scenario });
    }

    sendJson(res, 404, { error: 'Không tìm thấy endpoint mock.' });
  } catch (err) {
    sendJson(res, 400, { error: err?.message || 'Lỗi mock server.' });
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });

server.on('upgrade', (req, socket, head) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (url.pathname !== CABIN_WS_PATH && url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws, _req, url) => {
  const scenario = url.searchParams.get('scenario') || state.scenario;
  const timers = new Set();
  const intervals = new Set();
  let started = false;
  let closed = false;
  let sessionId = null;
  let sessionMeta = null;
  let startTimeMs = 0;
  let chargedMicro = 0;
  let pricePerMin = currentPricePerMin();
  let minutesPaid = 0;

  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!closed) fn();
    }, ms);
    timers.add(t);
    return t;
  };
  const every = (fn, ms) => {
    const iv = setInterval(() => {
      if (!closed) fn();
    }, ms);
    intervals.add(iv);
    return iv;
  };
  const clearAllTimers = () => {
    for (const t of timers) clearTimeout(t);
    for (const iv of intervals) clearInterval(iv);
    timers.clear();
    intervals.clear();
  };
  const send = (obj) => {
    if (closed || ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(obj)); } catch {}
  };

  // Ping 25 giây/lần giống relay thật.
  every(() => {
    if (ws.readyState === 1) {
      try { ws.ping(); } catch {}
    }
  }, 25_000);

  // Chờ khung start trong 10 giây.
  const startTimeout = later(() => {
    if (!started) failAndClose(CABIN_ERRORS.INVALID, 'Quá thời gian chờ khung khởi tạo phiên.');
  }, 10_000);

  function finalizeSession(reason) {
    if (closed) return;
    closed = true;
    clearAllTimers();
    const seconds = startTimeMs ? Math.max(1, Math.round((Date.now() - startTimeMs) / 1000)) : 0;

    // Hoàn phần giây chưa dùng theo khối 10 giây (giống mục 5 kế hoạch) khi dừng sớm trong phút cuối.
    if (started && minutesPaid > 0 && reason !== CABIN_ERRORS.INSUFFICIENT_CREDIT) {
      const billedTenSec = Math.ceil(seconds / 10) * 10;
      const maxPaidSec = minutesPaid * 60;
      const usedRatio = Math.min(maxPaidSec, billedTenSec) / 60;
      const finalCharged = Math.min(chargedMicro, Math.round(usedRatio * pricePerMin));
      const refund = chargedMicro - finalCharged;
      if (refund > 0) {
        state.balanceMicro += refund;
        chargedMicro = finalCharged;
      }
    }

    if (sessionId && sessionMeta) {
      state.activeSessions.delete(sessionId);
      state.recentSessions.unshift({
        ...sessionMeta,
        ended_at: new Date().toISOString(),
        seconds,
        charged_micro: chargedMicro,
        end_reason: reason,
      });
    }

    if (ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({
          type: S2C.ENDED,
          seconds,
          charged_micro: chargedMicro,
          balance_micro: state.balanceMicro,
          reason,
        }));
      } catch {}
      try { ws.close(1000, reason); } catch {}
    }
  }

  function failAndClose(code, message) {
    if (closed) return;
    send({ type: S2C.ERROR, code, message });
    finalizeSession(code);
  }

  ws.on('error', () => {
    finalizeSession('disconnect');
  });

  ws.on('close', () => {
    if (!closed) finalizeSession('disconnect');
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === C2S.PING) {
        send({ type: S2C.PONG });
        return;
      }

      if (msg.type === C2S.STOP) {
        finalizeSession('user');
        return;
      }

      if (msg.type === C2S.MEDIA_END) {
        return;
      }

      if (msg.type === C2S.AUDIO) {
        if (!started) return;
        if (typeof msg.data !== 'string' || msg.data.length > CABIN_MAX_AUDIO_FRAME_B64) {
          return failAndClose(CABIN_ERRORS.INVALID, 'Khung âm thanh không hợp lệ hoặc quá lớn.');
        }
        state.audioFramesReceived += 1;
        return;
      }

      if (msg.type === C2S.START) {
        if (started) return;
        clearTimeout(startTimeout);

        if (msg.v !== CABIN_PROTOCOL_VERSION) {
          return failAndClose(CABIN_ERRORS.INVALID, 'Phiên bản giao thức không khớp, hãy tải lại trang.');
        }
        if (!CABIN_SOURCES.includes(msg.source)) {
          return failAndClose(CABIN_ERRORS.INVALID, 'Nguồn âm thanh không hợp lệ.');
        }
        const validLang = CABIN_LANGUAGES.some(([c]) => c === msg.target_lang);
        if (!validLang) {
          return failAndClose(CABIN_ERRORS.INVALID, 'Ngôn ngữ đích chưa được hỗ trợ.');
        }
        if (state.settings.cabin_enabled !== '1' || scenario === 'disabled') {
          return failAndClose(CABIN_ERRORS.DISABLED, 'Tính năng Dịch Cabin hiện đang tạm tắt bởi quản trị viên.');
        }

        pricePerMin = currentPricePerMin();
        if (scenario === 'no_credit' || state.balanceMicro < pricePerMin) {
          return failAndClose(
            CABIN_ERRORS.INSUFFICIENT_CREDIT,
            'Số dư không đủ cho 1 phút dịch. Hãy nạp thêm credit để bắt đầu.'
          );
        }

        started = true;
        startTimeMs = Date.now();
        sessionId = 'cab_' + crypto.randomBytes(6).toString('hex');
        minutesPaid = 1;
        chargedMicro = pricePerMin;
        state.balanceMicro = Math.max(0, state.balanceMicro - pricePerMin);

        sessionMeta = {
          id: sessionId,
          user_id: 1,
          email: 'dev@localhost',
          mode: 'translate',
          source: msg.source,
          model: state.settings.cabin_model,
          target_lang: msg.target_lang,
          started_at: new Date(startTimeMs).toISOString(),
          startedMs: startTimeMs,
          seconds: 0,
          charged_micro: chargedMicro,
          credit_micro_per_min: pricePerMin,
        };
        state.activeSessions.set(sessionId, {
          meta: sessionMeta,
          ws,
          forceStop: (code, message) => failAndClose(code, message),
        });

        send({
          type: S2C.READY,
          session_id: sessionId,
          credit_micro_per_min: pricePerMin,
          balance_micro: state.balanceMicro,
          max_minutes: Number(state.settings.cabin_max_minutes) || 60,
        });

        startSimulation(msg.target_lang, scenario);
      }
    } catch {
      failAndClose(CABIN_ERRORS.INVALID, 'Khung dữ liệu gửi lên không đúng định dạng JSON.');
    }
  });

  function startSimulation(targetLang, activeScenario) {
    const turns = sampleTurnsFor(targetLang);
    let turnIdx = 0;
    let seg = 0;
    let pausedForReconnect = false;

    const scheduleTurn = () => {
      if (closed) return;
      if (pausedForReconnect) {
        later(scheduleTurn, 300);
        return;
      }
      const turn = turns[turnIdx % turns.length];
      turnIdx += 1;
      seg += 1;
      const curSeg = seg;
      const srcSteps = progressiveSteps(turn.src);
      const dstSteps = progressiveSteps(turn.dst);
      const stepMs = state.stepMs;

      // Phát câu gốc chạy dần (final: false → true)
      srcSteps.forEach((text, i) => {
        later(() => {
          send({ type: S2C.SOURCE, seg: curSeg, text, final: i === srcSteps.length - 1 });
        }, i * stepMs);
      });

      // Phát câu dịch nối theo ngay sau 1 nhịp và kèm âm thanh PCM 24 kHz
      dstSteps.forEach((text, i) => {
        later(() => {
          send({ type: S2C.TRANSLATED, seg: curSeg, text, final: i === dstSteps.length - 1 });
          if (i === 0 || i === dstSteps.length - 1) {
            send({ type: S2C.AUDIO, data: turn.audio });
          }
          if (activeScenario === 'interrupted' && i === 1) {
            send({ type: S2C.INTERRUPTED });
          }
        }, (i + 1) * stepMs);
      });

      const nextDelay = (dstSteps.length + 2) * stepMs;
      later(scheduleTurn, nextDelay);
    };

    later(scheduleTurn, 350);

    // Billing định kỳ (mặc định mỗi 10 giây để thử nhanh hơn thực tế)
    every(() => {
      const seconds = Math.max(1, Math.round((Date.now() - startTimeMs) / 1000));
      const minutesLeft = pricePerMin > 0 ? Math.floor(state.balanceMicro / pricePerMin) : 0;
      if (sessionMeta) {
        sessionMeta.seconds = seconds;
        sessionMeta.charged_micro = chargedMicro;
      }
      send({
        type: S2C.BILLING,
        seconds,
        charged_micro: chargedMicro,
        balance_micro: state.balanceMicro,
        minutes_left: minutesLeft,
      });
    }, state.billingMs);

    // Kịch bản reconnecting → resumed
    const reconnectDelay = state.reconnectMs > 0
      ? state.reconnectMs
      : activeScenario === 'reconnect' ? 2200 : 0;
    if (reconnectDelay > 0) {
      later(() => {
        pausedForReconnect = true;
        send({ type: S2C.RECONNECTING });
        later(() => {
          pausedForReconnect = false;
          send({ type: S2C.RESUMED });
        }, 1200);
      }, reconnectDelay);
    }

    // Kịch bản lỗi upstream sau khi thử nối lại
    if (activeScenario === 'upstream') {
      later(() => {
        pausedForReconnect = true;
        send({ type: S2C.RECONNECTING });
        later(() => {
          failAndClose(CABIN_ERRORS.UPSTREAM, 'Không thể kết nối lại tới máy chủ dịch AI. Phiên đã dừng.');
        }, 1500);
      }, 2000);
    }

    // Kịch bản sắp hết tiền / hết tiền giữa phiên
    const lowDelay = state.lowBalanceMs > 0
      ? state.lowBalanceMs
      : (activeScenario === 'low_balance' || activeScenario === 'insufficient_credit') ? 1500 : 0;
    if (lowDelay > 0) {
      later(() => {
        send({ type: S2C.LOW_BALANCE, minutes_left: 1 });
      }, lowDelay);
    }

    const exhaustDelay = state.exhaustMs > 0
      ? state.exhaustMs
      : activeScenario === 'insufficient_credit' ? 3500 : 0;
    if (exhaustDelay > 0) {
      later(() => {
        state.balanceMicro = 0;
        failAndClose(
          CABIN_ERRORS.INSUFFICIENT_CREDIT,
          'Bạn đã hết credit. Phiên dịch đã tự động dừng.'
        );
      }, exhaustDelay);
    }
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-cabin-ws] đang chạy tại http://localhost:${PORT} (WS: ws://localhost:${PORT}${CABIN_WS_PATH}, scenario=${state.scenario})`);
});

process.on('SIGTERM', () => {
  wss.close();
  server.close(() => process.exit(0));
});

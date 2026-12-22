/** Giá thật do ProxyAI báo. Không dùng một giá mặc định khi không lấy được bảng giá. */
const { MICRO, getDb } = require('../db');
const { CABIN_LANGUAGES } = require('./protocol');

const TTL = 10 * 60 * 1000;
// Route Next được bundle riêng với server.js: dùng chung cache và cả lần tải đang chờ.
const cache = globalThis[Symbol.for('dichai.cabin.models')] ??= new Map();

function liveUrl() {
  const override = process.env.CABIN_UPSTREAM_URL;
  const base = process.env.AI_BASE_URL;
  if (!override && !base) throw new Error('Thiếu cấu hình Live');
  const url = new URL(override || `${base.replace(/\/+$/, '')}/live`);
  url.protocol = url.protocol.replace(/^http/, 'ws');
  if (!['ws:', 'wss:'].includes(url.protocol)) throw new Error('URL Live không hợp lệ');
  return url.href.replace(/\/+$/, '');
}

function authHeaders() {
  if (!process.env.AI_API_KEY) throw new Error('Thiếu khoá Live');
  return { Authorization: `Bearer ${process.env.AI_API_KEY}` };
}

async function fetchModels(url) {
  // Không đặt cache 'no-store': trang /dich-cabin dựng sẵn cũng hỏi giá, Next sẽ báo lỗi khi làm mới trang.
  const response = await fetch(`${url.replace(/^ws/, 'http')}/models`, {
    headers: authHeaders(), signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Không lấy được giá Live');
  const body = await response.json();
  const models = body.data ?? body.models ?? body;
  if (!Array.isArray(models) || !models.length || models.some(m => typeof m?.id !== 'string')) {
    throw new Error('Bảng giá Live không hợp lệ');
  }
  return models;
}

async function liveModels() {
  const url = liveUrl();
  if (!cache.has(url)) cache.set(url, {});
  const entry = cache.get(url);
  if (entry.expires > Date.now()) return entry.models;
  if (!entry.loading) {
    entry.loading = fetchModels(url).then(models => {
      entry.models = models;
      entry.expires = Date.now() + TTL;
      return models;
    }).catch(err => {
      if (!entry.models) throw err;
      return entry.models;
    }).finally(() => { entry.loading = null; });
  }
  return entry.loading;
}

function options(list, key) {
  if (!Array.isArray(list)) return [];
  return list.map(o => typeof o === 'string' ? o : o?.[key]).filter(o => typeof o === 'string' && o);
}

/**
 * Chốt cùng một đơn giá và tập lựa chọn cho /config và cho relay.
 * Cabin chạy kiểu phiên dịch theo câu bằng model hội thoại (như ứng dụng Android);
 * model dịch đồng thời (kind translate) ra từng cụm 2–3 giây nên không dùng.
 */
function quote(models, settings) {
  const model = models.find(m => m.id === settings.cabin_model && m.kind === 'conversation');
  const usd = model?.usd_per_minute;
  if (typeof usd !== 'number' && typeof usd !== 'string') return null;
  const price = Math.round(Number(usd) * Number(settings.cabin_markup) * MICRO);
  if (!(price > 0) || !Number.isSafeInteger(price * 360)) return null;
  const voices = options(model.options?.voices, 'name');
  const codes = options(model.options?.languages, 'code');
  const languages = model.options?.languages == null ? CABIN_LANGUAGES :
    CABIN_LANGUAGES.filter(([code]) => codes.includes(code));
  const levels = options(model.thinking_levels, 'level').map(l => l.toLowerCase());
  // Mức suy nghĩ thấp nhất model nhận; gemini-3.8-live không nhận trường này.
  const thinking = ['minimal', 'low'].find(l => levels.includes(l)) ?? null;
  return { credit_micro_per_min: price, voices, languages, thinking };
}

/**
 * Token chữ mỗi phút đã tính sẵn trong giá phụ đề trực tiếp (dịch từng đoạn bằng model chữ).
 * Dùng thật thường dưới một nửa; relay ngừng dịch nháp khi quá nửa và ngừng dịch khi quá ba lần.
 */
const TEXT_TOKENS_PER_MIN = { input: 16000, output: 3000 };

function textModel(id) {
  const row = getDb().prepare('SELECT id, input_price_per_m, output_price_per_m FROM models WHERE id = ?').get(id);
  return row && row.input_price_per_m > 0 && row.output_price_per_m > 0 ? row : null;
}

function textUsdPerMinute(row) {
  return (TEXT_TOKENS_PER_MIN.input * row.input_price_per_m + TEXT_TOKENS_PER_MIN.output * row.output_price_per_m) / 1e6;
}

/**
 * Giá âm thanh tab kiểu phụ đề trực tiếp: model chép lời (theo phút) + phần token dịch chữ mỗi phút.
 * Trả null khi quản trị chọn kiểu giọng đọc hoặc thiếu giá: relay khi đó dùng model hội thoại như micro.
 */
function quoteTab(models, settings) {
  if (settings.cabin_tab_pipeline !== 'subtitle') return null;
  const live = models.find(m => m.id === settings.cabin_transcribe_model && m.kind === 'transcribe');
  const usd = live?.usd_per_minute;
  if (typeof usd !== 'number' && typeof usd !== 'string') return null;
  const text = textModel(settings.cabin_text_model);
  if (!(Number(usd) > 0) || !text) return null;
  const price = Math.round((Number(usd) + textUsdPerMinute(text)) * Number(settings.cabin_markup) * MICRO);
  if (!(price > 0) || !Number.isSafeInteger(price * 360)) return null;
  return {
    credit_micro_per_min: price, model: live.id, text_model: text.id,
    languages: CABIN_LANGUAGES, tokens: TEXT_TOKENS_PER_MIN,
  };
}

module.exports = { liveUrl, authHeaders, liveModels, quote, quoteTab, textUsdPerMinute, TEXT_TOKENS_PER_MIN };

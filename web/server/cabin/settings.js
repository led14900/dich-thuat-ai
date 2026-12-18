const { DEFAULT_SETTINGS, getDb, setSetting, tx } = require('../db');
const { liveModels, quote, quoteTab } = require('./live-models');

const KEYS = Object.keys(DEFAULT_SETTINGS).filter(k => k.startsWith('cabin_'));
const MODEL_KEYS = ['cabin_model', 'cabin_transcribe_model', 'cabin_text_model'];
const TEXT_KEYS = [...MODEL_KEYS, 'cabin_tab_pipeline'];
const PRICE_KEYS = [...TEXT_KEYS, 'cabin_markup'];

function cabinSettings() {
  const rows = getDb().prepare("SELECT key, value FROM settings WHERE key GLOB 'cabin_*'").all();
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

function valid(key, value) {
  if (key === 'cabin_enabled') return [0, 1, '0', '1', true, false].includes(value);
  if (key === 'cabin_tab_pipeline') return ['subtitle', 'voice'].includes(value);
  if (MODEL_KEYS.includes(key)) return typeof value === 'string' && /^[\w-]+\/[\w.:-]+$/.test(value);
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const n = Number(value);
  if (key === 'cabin_markup') return Number.isFinite(n) && n > 0;
  if (!Number.isSafeInteger(n) || n < 1) return false;
  return key !== 'cabin_max_minutes' || n <= 60;
}

/** Chỉ cho sửa các khoá Cabin. Có thể tắt tính năng ngay cả khi nhà cung cấp đang lỗi. */
async function updateSettings(body) {
  if (!body || typeof body !== 'object' || !Object.keys(body).length) return 'Thiếu cài đặt Cabin.';
  const changes = {};
  for (const [key, value] of Object.entries(body)) {
    if (!KEYS.includes(key) || !valid(key, value)) return `Cài đặt ${key} không hợp lệ.`;
    changes[key] = TEXT_KEYS.includes(key) ? value : String(Number(value));
  }
  const before = cabinSettings();
  const priceChanged = PRICE_KEYS.some(k => k in changes && before[k] !== changes[k]);
  let models;
  if (priceChanged) {
    models = await liveModels().catch(() => null);
    if (!models) return 'Chưa lấy được bảng giá Live. Vui lòng thử lại.';
  }
  return tx(() => {
    const next = { ...cabinSettings(), ...changes };
    if (models && !quote(models, next)) return 'Cần chọn model Live hội thoại có giá và hệ số hợp lệ.';
    if (models && next.cabin_tab_pipeline === 'subtitle' && !quoteTab(models, next)) {
      return 'Phụ đề trực tiếp cần model chép lời Live và model dịch chữ đều có giá.';
    }
    for (const [key, value] of Object.entries(changes)) setSetting(key, value);
    return null;
  });
}

module.exports = { cabinSettings, updateSettings };

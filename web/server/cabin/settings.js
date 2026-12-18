const { DEFAULT_SETTINGS, getDb, setSetting, tx } = require('../db');
const { liveModels, quote } = require('./live-models');

const KEYS = Object.keys(DEFAULT_SETTINGS).filter(k => k.startsWith('cabin_'));

function cabinSettings() {
  const rows = getDb().prepare("SELECT key, value FROM settings WHERE key GLOB 'cabin_*'").all();
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

function valid(key, value) {
  if (key === 'cabin_enabled') return [0, 1, '0', '1', true, false].includes(value);
  if (key === 'cabin_model') return typeof value === 'string' && /^[\w-]+\/[\w.:-]+$/.test(value);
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
    changes[key] = key === 'cabin_model' ? value : String(Number(value));
  }
  const before = cabinSettings();
  const priceChanged = ['cabin_model', 'cabin_markup'].some(k => k in changes && before[k] !== changes[k]);
  let models;
  if (priceChanged) {
    models = await liveModels().catch(() => null);
    if (!models) return 'Chưa lấy được bảng giá Live. Vui lòng thử lại.';
  }
  return tx(() => {
    if (models && !quote(models, { ...cabinSettings(), ...changes })) {
      return 'Cần chọn model dịch trực tiếp có giá và hệ số hợp lệ.';
    }
    for (const [key, value] of Object.entries(changes)) setSetting(key, value);
    return null;
  });
}

module.exports = { cabinSettings, updateSettings };

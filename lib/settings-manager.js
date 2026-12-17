/**
 * settings-manager.js
 * Persistent settings using JSON file in app userData directory.
 * Sensitive fields (apiKey, serviceAccountJson) are encrypted via safeStorage.
 */

const path = require('path');
const { app, safeStorage } = require('electron');
const fs = require('fs');
const PROMPT_TEMPLATES = require('./prompt-templates');
const { writeFileAtomicSync, TRANSIENT_CODES } = require('./atomic-json-store');
const { needsBilingualSections } = require('./translate-output-mode');

// Magic prefix to distinguish encrypted values from plaintext.
// Without this, we can't tell if a stored string is already encrypted
// or is a legacy plaintext value — leading to double-encryption or
// failed decryption on app restart.
const ENC_PREFIX = 'enc:';

// Giá trị phải ghi dạng rõ vì máy không có kho khoá (safeStorage không dùng
// được, ví dụ Linux không có keyring). Gắn nhãn rõ ràng để: (1) người/công cụ
// mở file thấy ngay đây là bí mật chưa mã hoá, (2) lần lưu sau khi kho khoá đã
// dùng được thì tự mã hoá lại, không bao giờ giữ dạng rõ khi đã có thể mã hoá.
const PLAIN_PREFIX = 'plain:';

function encryptionAvailable() {
  try {
    return !!(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

/**
 * Mã hoá một bí mật để ghi xuống đĩa.
 *
 * - Kho khoá dùng được: mã hoá ('enc:...'). Mã hoá ném lỗi thì NÉM tiếp — trước
 *   đây hàm âm thầm trả lại dạng rõ và FileStore.save() ghi khoá API/private
 *   key ra đĩa rồi báo thành công.
 * - Kho khoá không có: ghi 'plain:...' (app vẫn chạy được) và báo `insecure`
 *   để giao diện cảnh báo.
 * - `previous`: ciphertext đang có trên đĩa cho đúng giá trị này. Lần lưu một
 *   cài đặt không liên quan giữ nguyên nó thay vì mã hoá lại (hoặc tệ hơn, ghi
 *   dạng rõ khi kho khoá tạm thời không dùng được).
 *
 * @returns {{ value: string, insecure: boolean }}
 */
function encryptSecret(plainText, previous) {
  if (!plainText) return { value: '', insecure: false };
  // Already encrypted — return as-is (defensive guard against double-encrypt)
  if (plainText.startsWith(ENC_PREFIX)) return { value: plainText, insecure: false };
  if (previous && previous.plain === plainText && previous.cipher) {
    return { value: previous.cipher, insecure: false };
  }
  if (encryptionAvailable()) {
    const encrypted = safeStorage.encryptString(plainText).toString('base64');
    return { value: ENC_PREFIX + encrypted, insecure: false };
  }
  return { value: PLAIN_PREFIX + plainText, insecure: true };
}

function decryptString(cipherText) {
  if (!cipherText) return '';

  // Dạng rõ có nhãn (máy không có kho khoá lúc lưu).
  if (cipherText.startsWith(PLAIN_PREFIX)) return cipherText.slice(PLAIN_PREFIX.length);

  // New format: prefixed with 'enc:'
  if (cipherText.startsWith(ENC_PREFIX)) {
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        const raw = cipherText.slice(ENC_PREFIX.length);
        const buf = Buffer.from(raw, 'base64');
        return safeStorage.decryptString(buf);
      }
    } catch (err) {
      console.error('Giải mã dữ liệu thất bại:', err);
    }
    // Fail-safe: return the original encrypted text if safeStorage is temporarily unavailable,
    // avoiding overwriting and wiping out credentials when config is saved.
    return cipherText;
  }

  // Legacy format: raw base64 from previous safeStorage implementation (no prefix).
  // Try to decrypt it — if it works, great. If not, it's plaintext.
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(cipherText, 'base64');
      // safeStorage.decryptString throws if buffer is not valid ciphertext
      const decrypted = safeStorage.decryptString(buf);
      // Sanity check: decrypted result should not be empty for non-empty input
      if (decrypted) return decrypted;
    }
  } catch {
    // Not encrypted — it's a plaintext value (original setting before encryption was added)
  }
  return cipherText;
}

// Các trường bí mật: [khối cấu hình, tên trường].
const SECRET_FIELDS = [
  ['geminiAPI', 'apiKey'],
  ['vertexAI', 'serviceAccountJson'],
  ['openaiCompatible', 'apiKey'],
];
// Cờ chỉ để giao diện đọc (getAll), không bao giờ ghi xuống file.
const INSECURE_FLAG = 'secretsStoredInsecurely';

class FileStore {
  constructor(options) {
    this.path = path.join(app.getPath('userData'), options.name + '.json');
    // Chép sâu: chép nông thì recentFiles, vertexAI... trong store trỏ chung
    // vào DEFAULT_SETTINGS, sửa store là sửa luôn hằng mặc định trong RAM.
    this.defaults = structuredClone(options.defaults || {});
    this.store = structuredClone(this.defaults);
    // true khi file cài đặt có mà không đọc được (bị khoá...): lúc đó cấm ghi,
    // kẻo bản mặc định rỗng đè mất API key và mẫu prompt của người dùng.
    this.loadFailed = false;
    // Ciphertext đã đọc/ghi của từng bí mật, và cờ "đang lưu bí mật dạng rõ".
    this._loadedSecrets = {};
    this.secretsInsecure = false;
    this.load();
  }

  _readFileWithRetry() {
    for (let i = 0; ; i++) {
      try {
        return fs.readFileSync(this.path, 'utf8');
      } catch (err) {
        if (!TRANSIENT_CODES.has(err.code) || i >= 4) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30 * (i + 1));
      }
    }
  }

  load() {
    try {
      if (fs.existsSync(this.path)) {
        let data;
        try {
          data = this._readFileWithRetry();
        } catch (err) {
          this.loadFailed = true;
          throw err;
        }
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch (err) {
          // File hỏng: cất sang chỗ khác trước khi lần lưu tới đè lên, để còn
          // cứu API key bằng tay thay vì mất trắng.
          const keep = this.path.replace(/\.json$/, '') + `.corrupt-${Date.now()}.json`;
          try { fs.copyFileSync(this.path, keep); } catch { /* bỏ qua */ }
          console.error(`File cài đặt hỏng, đã giữ bản cũ ở ${path.basename(keep)}.`);
          throw err;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

        // Decrypt sensitive fields. Nhớ ciphertext gốc của từng trường để lần
        // lưu sau giữ nguyên nó khi giá trị không đổi (xem encryptSecret).
        this._loadedSecrets = {};
        this.secretsInsecure = false;
        for (const [block, field] of SECRET_FIELDS) {
          const stored = parsed[block] && parsed[block][field];
          if (typeof stored !== 'string') continue;
          const plain = decryptString(stored);
          parsed[block][field] = plain;
          if (stored.startsWith(PLAIN_PREFIX) && plain) this.secretsInsecure = true;
          if (stored.startsWith(ENC_PREFIX) && plain !== stored) {
            this._loadedSecrets[`${block}.${field}`] = { plain, cipher: stored };
          }
        }

        // File cũ (trước 1.2.5) chỉ có cờ `bilingual`. Phải suy ra translateMode
        // TRƯỚC khi trộn mặc định, không thì translateMode mặc định 'bilingual'
        // đè mất lựa chọn bilingual=false (chỉ bản dịch) của người dùng.
        if (parsed.translateMode === undefined && parsed.bilingual === false) {
          parsed.translateMode = 'clean';
        }

        this.store = mergeSettings(this.defaults, parsed);

        // Mẫu prompt dựng sẵn luôn lấy bản trong code: bản chép trong file cài
        // đặt từ lần lưu đầu tiên sẽ chặn người dùng nhận bản sửa của mẫu khi
        // nâng cấp app. Chỉ giữ mẫu tự tạo (không có builtin).
        if (Array.isArray(this.defaults.promptTemplates)) {
          const custom = Array.isArray(parsed.promptTemplates)
            ? parsed.promptTemplates.filter(t => t && !t.builtin)
            : [];
          this.store.promptTemplates = [...this.defaults.promptTemplates, ...custom];
        }
      }
    } catch (err) {
      console.error('Lỗi đọc settings:', err);
    }
  }

  /**
   * @param {object} [data] bản cần ghi; mặc định là store hiện tại.
   * @returns {boolean} true nếu đã ghi xuống đĩa thành công
   */
  save(data = this.store) {
    if (this.loadFailed) {
      console.error('Không lưu cài đặt: file cài đặt hiện có chưa đọc được, ghi lúc này sẽ đè mất dữ liệu.');
      return false;
    }
    try {
      // Clone the store to avoid encrypting in-memory working values
      const cloned = JSON.parse(JSON.stringify(data));

      // Mẫu dựng sẵn luôn được nạp lại từ code khi load(); ghi chúng (~34 KB)
      // xuống file ở mỗi lần lưu là thừa.
      if (Array.isArray(cloned.promptTemplates)) {
        cloned.promptTemplates = cloned.promptTemplates.filter(t => t && !t.builtin);
      }

      // serviceAccountJson dạng object (provider chấp nhận) cũng phải được mã
      // hoá, không ghi rõ private key xuống đĩa.
      if (cloned.vertexAI && cloned.vertexAI.serviceAccountJson && typeof cloned.vertexAI.serviceAccountJson === 'object') {
        cloned.vertexAI.serviceAccountJson = JSON.stringify(cloned.vertexAI.serviceAccountJson);
      }

      // Encrypt sensitive fields before writing to disk
      let insecure = false;
      const written = {};
      for (const [block, field] of SECRET_FIELDS) {
        if (!cloned[block] || typeof cloned[block][field] !== 'string') continue;
        const key = `${block}.${field}`;
        const plain = cloned[block][field];
        const r = encryptSecret(plain, this._loadedSecrets[key]);
        cloned[block][field] = r.value;
        if (r.insecure) insecure = true;
        if (r.value.startsWith(ENC_PREFIX) && r.value !== plain) written[key] = { plain, cipher: r.value };
      }
      delete cloned[INSECURE_FLAG];

      // Ghi ra file tạm + fsync rồi rename (nguyên tử trên cùng ổ đĩa, thử lại
      // khi Windows khoá file): mất điện giữa chừng không còn để lại file cài
      // đặt rỗng làm mất toàn bộ API key. Quyền 0600: khi máy không có kho khoá
      // (safeStorage không dùng được) khoá API nằm dạng rõ trong file này.
      writeFileAtomicSync(this.path, JSON.stringify(cloned, null, 2), { mode: 0o600 });
      this._loadedSecrets = written;
      this.secretsInsecure = insecure;
      if (insecure) {
        console.warn('Máy không có kho khoá an toàn: khoá API được lưu dạng rõ (nhãn "plain:") trong file cài đặt.');
      }
      return true;
    } catch (err) {
      console.error('Lỗi lưu settings:', err);
      return false;
    }
  }

  get(key) {
    return this.store[key];
  }

  set(key, value) {
    // Ghi thành công rồi mới đổi RAM: ghi hỏng mà RAM đã đổi thì cấu hình báo
    // lỗi vẫn có hiệu lực và bị lần lưu sau ghi luôn.
    const next = { ...this.store, [key]: value };
    if (!this.save(next)) return false;
    this.store = next;
    return true;
  }
}

// Các khối cấu hình lồng nhau: trộn từng trường, để trường mới thêm vào mặc
// định không bị mất khi file cũ (hoặc lần lưu một phần) thiếu trường đó.
const NESTED_KEYS = ['vertexAI', 'geminiAPI', 'openaiCompatible'];

function mergeSettings(base, patch) {
  const out = { ...base };
  // Bỏ qua giá trị undefined trong bản vá: `geminiAPI: undefined` từng đè mất
  // cả khối cấu hình cùng API key.
  for (const [k, v] of Object.entries(patch || {})) {
    if (v !== undefined) out[k] = v;
  }
  for (const k of NESTED_KEYS) {
    const a = base?.[k];
    const b = patch?.[k];
    const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
    if (isObj(a) && isObj(b)) {
      out[k] = { ...a, ...b };
    } else if (isObj(a) && !isObj(b)) {
      // null hoặc sai kiểu (file sửa tay) thì giữ khối đang có.
      out[k] = a;
    }
  }
  return out;
}

const DEFAULT_SETTINGS = {
  aiProvider: 'vertex-ai',
  model: 'gemini-3.1-flash-lite',
  vertexAI: {
    projectId: '',
    region: 'global',
    model: 'gemini-3.1-flash-lite',
    serviceAccountJson: '',
  },
  geminiAPI: {
    apiKey: '',
    model: 'gemini-3.5-flash',
  },
  // Generic OpenAI-compatible Chat Completions endpoint
  // (OpenAI, OpenRouter, Groq, DeepSeek, Ollama, LM Studio, vLLM, LiteLLM, ...)
  openaiCompatible: {
    baseUrl: 'https://api.airender.vn/v1',
    apiKey: '',
    model: 'gpt-5.6-luna',
    maxTokens: 0,       // 0 = dùng mức mặc định của app (65535, xem OpenAICompatibleProvider.DEFAULT_MAX_TOKENS)
    pricingInput: 0,    // USD / 1M input tokens — dùng để ước tính chi phí
    pricingOutput: 0,   // USD / 1M output tokens
  },
  dpi: 300,
  concurrentPages: 2,
  requestDelaySec: 2,
  uiLanguage: 'vi',
  sourceLanguage: 'auto',
  bilingual: true,
  translateMode: 'bilingual',
  translateLanguage: 'Tiếng Việt',
  outputFont: 'Times New Roman',
  outputFontSize: 12,
  pageSize: 'A4',
  customPrompt: '',
  promptTemplates: PROMPT_TEMPLATES,
  activePromptTemplate: 'default',
  theme: 'dark',
  recentFiles: [],
};

class SettingsManager {
  constructor() {
    this.store = new FileStore({
      name: 'pdf-ai-converter-settings',
      defaults: DEFAULT_SETTINGS,
    });

    // Migrations without triggering immediate redundant writes.
    // `== null` (không phải `=== undefined`): mergeSettings đã điền mặc định
    // cho trường thiếu, nên chỉ còn trường hợp file sửa tay thành null.
    let changed = false;
    const VALID_PROVIDERS = ['vertex-ai', 'gemini-api', 'openai-compatible'];
    const currentProvider = this.store.get('aiProvider');
    if (!VALID_PROVIDERS.includes(currentProvider)) {
      this.store.store['aiProvider'] = 'vertex-ai';
      changed = true;
    }
    // Backfill openaiCompatible block for settings files written before this provider existed
    if (!this.store.get('openaiCompatible')) {
      this.store.store['openaiCompatible'] = { ...DEFAULT_SETTINGS.openaiCompatible };
      changed = true;
    }
    if (!this.store.get('geminiAPI')) {
      this.store.store['geminiAPI'] = {
        apiKey: '',
        model: 'gemini-3.5-flash',
      };
      changed = true;
    }
    if (!this.store.get('model')) {
      this.store.store['model'] = 'gemini-3.1-flash-lite';
      changed = true;
    }
    if (this.store.get('bilingual') == null) {
      this.store.store['bilingual'] = true;
      changed = true;
    }
    if (this.store.get('sourceLanguage') == null) {
      this.store.store['sourceLanguage'] = 'auto';
      changed = true;
    }
    if (this.store.get('concurrentPages') == null) {
      this.store.store['concurrentPages'] = 2;
      changed = true;
    }
    if (this.store.get('requestDelaySec') == null) {
      this.store.store['requestDelaySec'] = 2;
      changed = true;
    }

    if (changed) {
      this.store.save();
    }
  }

  /**
   * Kèm cờ `secretsStoredInsecurely` (không lưu xuống file): true khi máy không
   * có kho khoá và khoá API đang nằm dạng rõ trong file cài đặt, để giao diện
   * hiện cảnh báo.
   */
  getAll() {
    return { ...this.store.store, [INSECURE_FLAG]: this.store.secretsInsecure };
  }

  /** Trạng thái lưu bí mật, cho nơi muốn hỏi riêng. */
  getSecretStorageStatus() {
    return { encryptionAvailable: encryptionAvailable(), storedInsecurely: this.store.secretsInsecure };
  }

  saveAll(settings) {
    // Cờ chỉ đọc từ getAll() bị renderer gửi ngược lại: bỏ đi, không lưu.
    if (settings && typeof settings === 'object' && INSECURE_FLAG in settings) {
      const { [INSECURE_FLAG]: _drop, ...rest } = settings;
      settings = rest;
    }
    const next = mergeSettings(this.store.store, settings);
    // Giữ cờ cũ `bilingual` khớp với translateMode, để chỗ nào còn đọc cờ cũ
    // không thấy hai trường mâu thuẫn.
    if (settings && settings.translateMode !== undefined) {
      next.bilingual = needsBilingualSections(next);
    }
    // Ghi thành công rồi mới thay cấu hình trong RAM (như HistoryManager._commit).
    if (!this.store.save(next)) return false;
    this.store.store = next;
    return true;
  }

  get(key) {
    return this.store.get(key);
  }

  set(key, value) {
    return this.store.set(key, value);
  }
}

module.exports = SettingsManager;
// Cho kiểm thử (Electron được giả lập trong test).
module.exports._internal = { encryptSecret, decryptString, PLAIN_PREFIX, ENC_PREFIX };

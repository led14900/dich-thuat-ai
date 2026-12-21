/**
 * openai-compatible.js — Generic OpenAI-compatible Chat Completions Provider
 *
 * Works with any endpoint that speaks the OpenAI `/v1/chat/completions` dialect:
 * OpenAI, OpenRouter, Groq, Together, DeepSeek, xAI, Mistral, Ollama, LM Studio,
 * vLLM, LiteLLM proxies, Azure-style gateways, etc.
 *
 * Inherits the streaming/retry pipeline from BaseProvider and only overrides the
 * wire-format hooks (_buildTextRequestBody / _buildImageRequestBody / _parseStreamChunk).
 */

const BaseProvider = require('./base-provider');

// Params that some OpenAI-compatible servers reject outright (reasoning models,
// llama.cpp servers, older proxies). On a 400 mentioning one of these we retry
// with the offending params stripped instead of failing the whole page.
// max_completion_tokens: sau khi đã đổi tên từ max_tokens, endpoint vẫn có thể
// từ chối nó ở vòng sau — phải nằm trong danh sách thì mới xử lý được.
const OPTIONAL_PARAMS = ['temperature', 'max_tokens', 'max_completion_tokens', 'stream_options', 'reasoning_effort'];
const TOKEN_PARAMS = ['max_tokens', 'max_completion_tokens'];

// "at most 16384", "maximum is 8192", "<= 32768"...: trần token endpoint cho phép.
const TOKEN_CAP_RE = /(?:at most|maximum(?: value)?(?: is| of)?|must be (?:less than or equal to|<=)|<=|less than or equal to|up to)\s*(\d{3,7})/i;

// Lỗi 400 nói rõ tham số không dùng được với endpoint/model này thì mới ghi nhớ
// để bỏ luôn ở các trang sau. Lỗi vượt context length chỉ do trang này quá dài,
// có nhắc chữ "max_tokens" cũng không được ghi nhớ.
const PARAM_ERROR_RE = /unsupported|not supported|unknown|unrecognized|invalid|not allowed|extra (?:inputs|fields)|does not support|too large|at most|must be (?:less|at most|<=)/i;
const CONTEXT_ERROR_RE = /context[ _]length|context window|too many tokens in/i;

class OpenAICompatibleProvider extends BaseProvider {
  // Gateways in front of OpenAI-compatible models are far stricter than Google's
  // 20 MB inline limit — many reject bodies over a few MB, or answer 200 with an
  // empty completion. 4 MB encoded leaves room for the prompt inside a 5 MB cap.
  static MAX_IMAGE_BYTES = 4 * 1024 * 1024;
  // Same budget Gemini asks for. Omitting max_tokens lets the endpoint apply its
  // own default — often 1024 or less — which silently truncates a translated page.
  static DEFAULT_MAX_TOKENS = 65535;

  /**
   * @param {string} baseUrl   e.g. https://api.openai.com/v1
   * @param {string} apiKey    Bearer token (may be empty for local servers like Ollama)
   * @param {string} model     Model ID as the endpoint expects it
   * @param {object} options   { maxTokens, pricing: { input, output } }
   */
  constructor(baseUrl = '', apiKey = '', model = '', options = {}) {
    super(model || '');
    this.baseUrl = OpenAICompatibleProvider.normalizeBaseUrl(baseUrl);
    this.apiKey = apiKey || '';
    this.maxTokens = Number(options.maxTokens) > 0 ? Number(options.maxTokens) : null;
    this.pricing = {
      input: Math.max(0, Number(options.pricing?.input) || 0),
      output: Math.max(0, Number(options.pricing?.output) || 0),
    };
    // Tham số endpoint này đã từ chối: nhớ lại để các trang sau bỏ ngay từ đầu,
    // khỏi mỗi trang tốn thêm một request 400 (kèm cả ảnh base64 vài MB).
    this._unsupportedParams = new Set();
    // max_tokens -> max_completion_tokens khi endpoint đòi (model reasoning của OpenAI).
    this._useMaxCompletionTokens = false;
    // Trần token endpoint báo trong lỗi 400 ("at most 16384"): hạ xuống mức đó
    // thay vì xoá hẳn tham số, để endpoint không tự áp mức mặc định thấp.
    this._maxTokensCap = null;
  }

  /**
   * Accepts whatever the user pasted and returns a clean `.../v1` style root.
   * Strips trailing slashes and a trailing `/chat/completions` (a very common paste mistake).
   */
  static normalizeBaseUrl(url) {
    let u = (url || '').trim();
    if (!u) return '';
    u = u.replace(/\s+/g, '');
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/chat\/completions$/i, '');
    u = u.replace(/\/+$/, '');
    return u;
  }

  get providerName() {
    return 'OpenAI Compatible';
  }

  async _validateConfig() {
    if (!this.baseUrl) {
      throw new Error('Base URL chưa được cấu hình. Ví dụ: https://api.openai.com/v1');
    }
    if (!/^https?:\/\//i.test(this.baseUrl)) {
      throw new Error('Base URL phải bắt đầu bằng http:// hoặc https://');
    }
    assertSafeTransport(this.baseUrl);
    if (!this.model) {
      throw new Error('Chưa chọn Model ID cho endpoint OpenAI Compatible.');
    }
    if (this.apiKey.startsWith('enc:')) {
      // Giải mã khoá thất bại (keychain hệ điều hành không mở được): đừng gửi
      // chuỗi mã hoá này lên máy chủ bên thứ ba làm API key.
      throw new Error('Không giải mã được API Key đã lưu. Vui lòng nhập lại API Key trong Cài đặt.');
    }
  }

  async _getHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    // Local servers (Ollama / LM Studio) usually need no key — only send it when present.
    if (this.apiKey) headers['Authorization'] = `Bearer ${this.apiKey}`;
    return headers;
  }

  get chatCompletionsUrl() {
    return `${this.baseUrl}/chat/completions`;
  }

  get modelsUrl() {
    return `${this.baseUrl}/models`;
  }

  // BaseProvider posts to this URL for both text and image streams.
  get streamGenerateUrl() {
    return this.chatCompletionsUrl;
  }

  // ── Wire format ──────────────────────────────────────────────────────────

  _buildBaseChatBody(messages) {
    const body = {
      model: this.model,
      messages,
      stream: true,
      // Ask for usage on the final chunk — silently dropped by servers that ignore it,
      // and stripped by the 400-fallback on servers that reject it.
      stream_options: { include_usage: true },
      temperature: 0.1,
      max_tokens: this.maxTokens || this.constructor.DEFAULT_MAX_TOKENS,
    };
    return this._applyParamQuirks(body);
  }

  /** Bỏ / đổi tên những tham số endpoint này đã từng từ chối. */
  _applyParamQuirks(body) {
    if (this._useMaxCompletionTokens && 'max_tokens' in body) {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }
    if (this._maxTokensCap) {
      for (const p of TOKEN_PARAMS) {
        if (p in body && body[p] > this._maxTokensCap) body[p] = this._maxTokensCap;
      }
    }
    for (const p of this._unsupportedParams) delete body[p];
    return body;
  }

  _buildTextRequestBody(prompt) {
    return this._buildBaseChatBody([{ role: 'user', content: prompt }]);
  }

  _buildImageRequestBody(prompt, base64Image, mimeType = 'image/png') {
    return this._buildBaseChatBody([
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Image}` } },
        ],
      },
    ]);
  }

  /**
   * OpenAI streaming delta shape. The final chunk may carry `usage` with empty choices.
   */
  _parseStreamChunk(data) {
    const choice = data?.choices?.[0];
    const delta = choice?.delta || {};

    // `content` is normally a string; a few gateways send an array of parts.
    // Bỏ part suy luận (thinking/reasoning) như nhánh Gemini, không để lọt vào bản dịch.
    const joinParts = (parts) => parts
      .filter(part => typeof part === 'string'
        || (part && !part.thought && part.type !== 'thinking' && part.type !== 'reasoning'))
      .map(part => (typeof part === 'string' ? part : part.text || ''))
      .join('');
    let text = '';
    if (typeof delta.content === 'string') {
      text = delta.content;
    } else if (Array.isArray(delta.content)) {
      text = joinParts(delta.content);
    } else if (typeof choice?.message?.content === 'string') {
      // Server ignored `stream: true` and answered with a full chat completion
      text = choice.message.content;
    } else if (Array.isArray(choice?.message?.content)) {
      text = joinParts(choice.message.content);
    } else if (typeof choice?.text === 'string') {
      // Legacy /completions-style servers
      text = choice.text;
    }

    const usage = data?.usage ? this._extractUsageStats(data) : null;
    // Null on every chunk but the last; 'length' means the page was cut short.
    // Model từ chối qua trường `refusal` (không qua content_filter): báo đúng
    // lý do thay vì "nội dung rỗng".
    const refusal = delta.refusal || choice?.message?.refusal;
    const finishReason = choice?.finish_reason || (refusal && !text ? 'refusal' : null);
    return { text, usage, finishReason };
  }

  _extractUsageStats(responseData) {
    const usage = responseData?.usage || {};
    // Vài gateway dùng tên kiểu Responses API (input_tokens/output_tokens) hoặc
    // trả số dạng chuỗi: ép về số, không thì phép cộng thành nối chuỗi.
    const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const inputTokens = num(usage.prompt_tokens ?? usage.input_tokens);
    const outputTokens = num(usage.completion_tokens ?? usage.output_tokens);
    const totalTokens = num(usage.total_tokens) || (inputTokens + outputTokens);

    const costUSD =
      (inputTokens * this.pricing.input + outputTokens * this.pricing.output) / 1_000_000;

    return { inputTokens, outputTokens, totalTokens, costUSD };
  }

  // ── Compatibility fallback ───────────────────────────────────────────────

  /**
   * Wraps the inherited retry logic: if the server rejects the request with a 400
   * naming an optional param (common with reasoning models and local servers),
   * retry once with those params removed.
   */
  async _fetchWithRetry(url, options, maxRetries) {
    let response = await super._fetchWithRetry(url, options, maxRetries);
    // Xét mã lỗi TRƯỚC khi parse lại body: body chứa ảnh base64 vài MB, parse
    // nó cho mọi trang thành công là tốn CPU và bộ nhớ vô ích.
    if (response.status !== 400 || !options.body) return response;

    let body;
    try {
      body = JSON.parse(options.body);
    } catch {
      return response;
    }

    // Nhiều API chỉ báo MỘT tham số sai mỗi lần (lần 1 max_tokens, lần 2 mới tới
    // temperature): thử lại tối đa theo số tham số tuỳ chọn, không chỉ một lần.
    for (let round = 0; round < OPTIONAL_PARAMS.length && response.status === 400; round++) {
      let errText = '';
      // super đã tắt đồng hồ sau khi có header: hẹn lại đồng hồ chờ khi đọc body lỗi,
      // máy chủ gửi header 400 rồi im lặng thì không treo lane tới khi job bị huỷ.
      try {
        options.guard?.armIdle?.();
        errText = (await response.clone().text()).slice(0, 4000);
      } catch {
        return response;
      } finally {
        options.guard?.disarm?.();
      }
      const contextError = CONTEXT_ERROR_RE.test(errText);
      // Vượt context khi người dùng/vận hành tự đặt trần token (maxTokens): gửi lại mà bỏ
      // max_tokens là mất trần chi phí đó, nên để lỗi đi lên. Chỉ trần mặc định
      // (DEFAULT_MAX_TOKENS) mới được bỏ để endpoint tự dùng phần context còn lại.
      if (contextError && this.maxTokens) return response;
      const remember = PARAM_ERROR_RE.test(errText) && !contextError;

      let changed = false;
      const offenders = [];
      // Giá trị token vượt trần ("at most 16384"): hạ xuống trần, đừng xoá hẳn
      // tham số (và đừng ghi nhớ là "không hỗ trợ").
      const capMatch = TOKEN_CAP_RE.exec(errText);
      const tokenParam = TOKEN_PARAMS.find(p => p in body && errText.includes(p));
      const cap = capMatch ? Number(capMatch[1]) : 0;
      if (tokenParam && cap > 0 && body[tokenParam] > cap && !contextError) {
        body[tokenParam] = cap;
        this._maxTokensCap = cap;
        offenders.push(`${tokenParam} → ${cap}`);
        changed = true;
      } else if ('max_tokens' in body && /max_completion_tokens/.test(errText)) {
        // Đổi tên chứ không xoá: xoá hẳn thì endpoint tự áp giới hạn mặc định
        // (thường rất thấp) và trang dài bị cắt.
        if (remember) this._useMaxCompletionTokens = true;
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
        offenders.push('max_tokens → max_completion_tokens');
        changed = true;
      } else {
        for (const param of OPTIONAL_PARAMS) {
          // `max_tokens` là chuỗi con của `max_completion_tokens`: so nguyên từ.
          if (param in body && new RegExp(`(^|[^a-z_])${param}([^a-z_]|$)`).test(errText)) {
            delete body[param];
            if (remember) this._unsupportedParams.add(param);
            offenders.push(param);
            changed = true;
          }
        }
      }
      if (!changed) return response;

      console.warn(
        `[OpenAI Compatible] Endpoint từ chối tham số: ${offenders.join(', ')} — thử lại không kèm tham số này.`
      );
      try { await response.body?.cancel(); } catch { /* đã đóng */ }
      response = await super._fetchWithRetry(
        url,
        { ...options, body: JSON.stringify(body) },
        maxRetries
      );
    }
    return response;
  }

  // ── Discovery / diagnostics ──────────────────────────────────────────────

  async listModels() {
    if (!this.baseUrl) {
      throw new Error('Base URL trống — vui lòng nhập Base URL (ví dụ: https://api.openai.com/v1)');
    }
    // Cùng các kiểm tra như lúc dịch: không gửi khoá chưa giải mã (enc:...) hay
    // gửi khoá qua HTTP thường tới máy chủ bên ngoài.
    if (!/^https?:\/\//i.test(this.baseUrl)) {
      throw new Error('Base URL phải bắt đầu bằng http:// hoặc https://');
    }
    assertSafeTransport(this.baseUrl);
    if (this.apiKey.startsWith('enc:')) {
      throw new Error('Không giải mã được API Key đã lưu. Vui lòng nhập lại API Key trong Cài đặt.');
    }

    const headers = await this._getHeaders();
    const resp = await fetch(this.modelsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(
        `Không lấy được danh sách model (HTTP ${resp.status}): ${errText.slice(0, 200)}`
      );
    }

    const json = await resp.json();
    // OpenAI: { data: [{ id }] }. Some gateways return a bare array.
    // JSON `null` hay phần tử null trong mảng không được làm sập cả màn hình Cài đặt.
    const rawList = Array.isArray(json) ? json
      : Array.isArray(json?.data) ? json.data
        : Array.isArray(json?.models) ? json.models : [];

    return rawList
      .map(m => {
        if (!m) return null;
        const id = typeof m === 'string' ? m : (m.id || m.name || '');
        if (!id) return null;
        return { id, name: id, pricing: null, limits: null };
      })
      .filter(Boolean)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async testConnection() {
    try {
      await this._validateConfig();

      const headers = await this._getHeaders();
      // Goes through _fetchWithRetry (not a bare fetch) so the 400 param-strip fallback applies —
      // reasoning models that reject `max_tokens` must not be reported as a broken connection.
      const resp = await this._fetchWithRetry(
        this.chatCompletionsUrl,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(this._applyParamQuirks({
            model: this.model,
            messages: [{ role: 'user', content: 'Hi' }],
            max_tokens: 5,
            stream: false,
          })),
          signal: AbortSignal.timeout(30000),
        },
        0 // no exponential-backoff retries during a connection test — fail fast
      );

      if (!resp.ok) {
        const errText = await resp.text();
        let errMsg = errText.slice(0, 250);
        try {
          const errJson = JSON.parse(errText);
          errMsg = errJson.error?.message || errJson.message || errMsg;
        } catch { }

        if (resp.status === 401 || resp.status === 403) {
          return { success: false, message: `API Key không hợp lệ hoặc không có quyền: ${errMsg}` };
        }
        if (resp.status === 404) {
          return {
            success: false,
            message: `Không tìm thấy endpoint/model. Kiểm tra lại Base URL (thường kết thúc bằng /v1) và Model ID. Chi tiết: ${errMsg}`,
          };
        }
        return { success: false, message: `Lỗi kết nối (HTTP ${resp.status}): ${errMsg}` };
      }

      // HTTP 200 chưa chắc là endpoint đúng: trang HTML của proxy/captive portal
      // hay JSON chứa `error` cũng trả 200. Lỗi đọc body là lỗi thật, không nuốt.
      let okText;
      try {
        okText = await resp.text();
      } catch (e) {
        return { success: false, message: `Không đọc được phản hồi của endpoint: ${timeoutMessage(e)}` };
      }
      const probe = checkProbeBody(okText);
      if (probe) return { success: false, message: `Endpoint trả HTTP 200 nhưng không phải phản hồi hợp lệ: ${probe}` };

      let models = [];
      try {
        models = await this.listModels();
      } catch (e) {
        // /models is optional on many self-hosted servers — connection is still valid.
        console.warn('listModels không khả dụng:', e.message);
      }

      return {
        success: true,
        message: `Kết nối endpoint OpenAI Compatible thành công! (model: ${this.model})`,
        models,
      };
    } catch (err) {
      return { success: false, message: timeoutMessage(err) };
    }
  }
}

/** Lỗi hết giờ của AbortSignal.timeout có câu tiếng Anh thô: đổi sang câu dễ hiểu. */
function timeoutMessage(err) {
  if (err?.name === 'TimeoutError') {
    return 'Máy chủ không phản hồi kịp (hết thời gian chờ). Kiểm tra mạng hoặc thử lại sau.';
  }
  return err?.message || String(err);
}

/**
 * HTTP thường chỉ được dùng cho máy chủ trong máy/mạng nội bộ (Ollama, LM
 * Studio, proxy trong Docker). Gửi API key và nội dung tài liệu qua HTTP tới
 * máy chủ ngoài Internet là lộ cả hai trên đường truyền.
 */
function assertSafeTransport(baseUrl) {
  let u;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new Error('Base URL không hợp lệ. Ví dụ: https://api.openai.com/v1');
  }
  if (u.protocol !== 'http:') return;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const local =
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') ||
    !host.includes('.') || // tên máy trong LAN / tên service Docker
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) ||
    host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host);
  if (!local) {
    throw new Error('Base URL dùng http:// tới máy chủ ngoài Internet sẽ gửi API Key và nội dung tài liệu không mã hoá. Hãy dùng https://.');
  }
}

/**
 * Kiểm tra body của request thử. Trả chuỗi mô tả lỗi, hoặc null nếu ổn.
 * Chỉ bắt các trường hợp chắc chắn hỏng (HTML, JSON có `error`) để không báo
 * nhầm với gateway trả định dạng hơi khác chuẩn.
 */
function checkProbeBody(text) {
  const t = (text || '').trim();
  if (!t) return 'phản hồi rỗng';
  if (/^<(?:!doctype|html)/i.test(t)) return 'máy chủ trả về trang HTML (sai Base URL?)';
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    // Request thử là stream: false, phản hồi đúng phải là JSON.
    return 'phản hồi không phải JSON (sai Base URL?)';
  }
  if (j && j.error) {
    const e = j.error;
    return typeof e === 'string' ? e : (e.message || JSON.stringify(e)).slice(0, 250);
  }
  // Chat Completions luôn có `choices` (kể cả khi hết token ở request thử).
  if (!j || !Array.isArray(j.choices)) return 'phản hồi không có trường choices của Chat Completions';
  return null;
}

module.exports = OpenAICompatibleProvider;
module.exports.checkProbeBody = checkProbeBody;

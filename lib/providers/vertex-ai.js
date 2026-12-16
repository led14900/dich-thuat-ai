/**
 * vertex-ai.js — Gemini Enterprise Agent Platform Provider (Vertex AI)
 * Inherits from BaseProvider.
 */

const BaseProvider = require('./base-provider');
const { readGeminiProbe, probeErrorMessage } = require('./gemini-api');

const PRICING_PER_M_TOKENS = {
  'gemini-3.5-flash':       { input: 0.15,  output: 0.60 },
  'gemini-3.1-flash-lite':  { input: 0.025, output: 0.10 },
  // Giá GA (0,15/0,60 là giá bản preview cũ, thấp hơn thực tế nhiều).
  'gemini-2.5-flash':       { input: 0.30,  output: 2.50 },
  'gemini-2.5-flash-lite':  { input: 0.10,  output: 0.40 },
  'gemini-2.5-pro':         { input: 1.25,  output: 10.0 },
};

/**
 * Giá theo model, nhận cả ID có hậu tố phiên bản (gemini-2.5-pro-001): lấy khoá
 * dài nhất mà ID bắt đầu bằng nó. Không khớp thì null.
 */
function pricingFor(model) {
  const id = String(model || '').toLowerCase();
  if (PRICING_PER_M_TOKENS[id]) return PRICING_PER_M_TOKENS[id];
  const key = Object.keys(PRICING_PER_M_TOKENS)
    .filter(k => id.startsWith(k + '-') || id.startsWith(k + '@'))
    .sort((a, b) => b.length - a.length)[0];
  return key ? PRICING_PER_M_TOKENS[key] : null;
}

class VertexAIProvider extends BaseProvider {
  // Google caps a whole request at 20 MB including base64 overhead; 15 MB for the
  // page image leaves headroom for the prompt. Rarely reached at 2000px, but it
  // keeps an unusually dense page from failing the request outright.
  static MAX_IMAGE_BYTES = 15 * 1024 * 1024;

  constructor(projectId, region = 'global', model = 'gemini-3.1-flash-lite', serviceAccountJson = '') {
    // Cắt khoảng trắng lỡ dán kèm: chúng nằm thẳng trong URL.
    super(String(model || 'gemini-3.1-flash-lite').trim());
    this.projectId = String(projectId || '').trim();
    // Chữ thường: "Global" không khớp nhánh endpoint toàn cầu và tạo ra hostname
    // Global-aiplatform.googleapis.com không tồn tại.
    this.region = String(region || 'global').trim().toLowerCase() || 'global';
    this.serviceAccountJson = serviceAccountJson;
    this._accessToken = null;
    this._tokenExpiry = 0;
    // Một lượt xin token dùng chung cho mọi trang đang chờ (single-flight).
    this._tokenPromise = null;
  }

  get providerName() {
    return 'Vertex AI';
  }

  async _validateConfig() {
    if (!this.projectId) throw new Error('Vertex AI Project ID không được cấu hình');
    if (!this.serviceAccountJson) {
      throw new Error('Service Account JSON chưa được cấu hình. Vui lòng paste JSON vào phần Cài đặt.');
    }
    // region nằm trong hostname nhận Bearer token: chỉ cho chữ, số, gạch ngang,
    // để giá trị lạ không đưa token tới máy chủ khác *.googleapis.com.
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(this.region)) {
      throw new Error(`Vertex AI region không hợp lệ: "${this.region}". Ví dụ: global, us-central1, asia-southeast1.`);
    }
    if (typeof this.serviceAccountJson === 'string' && this.serviceAccountJson.startsWith('enc:')) {
      throw new Error('Không giải mã được Service Account JSON đã lưu. Vui lòng paste lại trong Cài đặt.');
    }
  }

  async _getHeaders() {
    const token = await this._getAccessToken();
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    };
  }

  get apiEndpoint() {
    if (this.region === 'global') {
      return 'https://aiplatform.googleapis.com';
    }
    return `https://${this.region}-aiplatform.googleapis.com`;
  }

  _modelUrl(model, method) {
    return `${this.apiEndpoint}/v1/projects/${encodeURIComponent(this.projectId)}/locations/${this.region}` +
      `/publishers/google/models/${encodeURIComponent(model)}:${method}`;
  }

  get streamGenerateUrl() {
    return `${this._modelUrl(this.model, 'streamGenerateContent')}?alt=sse`;
  }

  /** Bỏ token đang đệm (bị thu hồi / hết hạn sớm) để lần sau xin token mới. */
  _invalidateAccessToken() {
    this._accessToken = null;
    this._tokenExpiry = 0;
  }

  /**
   * 401 nghĩa là token đệm không còn dùng được (bị thu hồi sớm, đồng hồ lệch):
   * xin token mới và gửi lại một lần, thay vì mọi trang sau cứ gửi token cũ.
   */
  async _fetchWithRetry(url, options, maxRetries) {
    let response = await super._fetchWithRetry(url, options, maxRetries);
    if (response.status === 401 && options.headers?.Authorization) {
      try { await response.body?.cancel(); } catch { /* đã đóng */ }
      this._invalidateAccessToken();
      const headers = await this._getHeaders();
      response = await super._fetchWithRetry(url, { ...options, headers }, maxRetries);
    }
    return response;
  }

  async _getAccessToken() {
    const now = Date.now();
    if (this._accessToken && now < this._tokenExpiry - 60000) {
      return this._accessToken;
    }

    if (this.serviceAccountJson) {
      // Nhiều trang cùng bắt đầu (hoặc token vừa hết hạn) chỉ xin token MỘT lần.
      if (!this._tokenPromise) {
        this._tokenPromise = this._getTokenFromServiceAccount()
          .finally(() => { this._tokenPromise = null; });
      }
      return this._tokenPromise;
    }

    throw new Error('Service Account JSON chưa được cấu hình.');
  }

  async _getTokenFromServiceAccount() {
    try {
      const sa = typeof this.serviceAccountJson === 'string'
        ? JSON.parse(this.serviceAccountJson)
        : this.serviceAccountJson;

      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const payload = Buffer.from(JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      })).toString('base64url');

      const crypto = require('crypto');
      const sign = crypto.createSign('RSA-SHA256');
      sign.update(`${header}.${payload}`);
      const sig = sign.sign(sa.private_key, 'base64url');
      const jwt = `${header}.${payload}.${sig}`;

      const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: jwt,
        }),
        // Bước này chạy trước khi request dịch có đồng hồ canh: không có hạn
        // giờ thì kết nối OAuth treo là cả tác vụ treo theo.
        signal: AbortSignal.timeout(30_000),
      });

      if (!resp.ok) {
        // Lý do của Google (invalid_grant do lệch đồng hồ máy, khoá bị thu hồi...)
        // là thứ người dùng cần để tự sửa; chỉ báo mã HTTP thì không biết làm gì.
        let reason = '';
        try {
          const j = await resp.json();
          reason = String(j.error_description || j.error || '').slice(0, 200);
        } catch { /* body không phải JSON */ }
        throw new Error(`Token exchange failed: ${resp.status}${reason ? ` (${reason})` : ''}`);
      }
      const data = await resp.json();
      if (!data?.access_token) throw new Error('Google không trả về access_token');
      // expires_in thiếu/sai kiểu thì _tokenExpiry thành NaN và trang nào cũng xin token lại.
      const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
      this._accessToken = data.access_token;
      this._tokenExpiry = Date.now() + expiresIn * 1000;
      return this._accessToken;
    } catch (err) {
      throw new Error(`Vertex AI auth error: ${err.message}`);
    }
  }

  _extractUsageStats(responseData) {
    const usage = responseData?.usageMetadata || {};
    const inputTokens = usage.promptTokenCount || 0;
    // Token suy luận (thinking) được Google tính tiền theo giá output.
    const outputTokens = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
    const totalTokens = usage.totalTokenCount || (inputTokens + outputTokens);

    // Model không có trong bảng giá: không mượn giá của model khác (bản Pro đắt
    // gấp chục lần bản Flash), ghi 0 kèm cờ "chưa biết giá".
    const pricing = pricingFor(this.model);
    if (!pricing) return { inputTokens, outputTokens, totalTokens, costUSD: 0, costUnknown: true };
    const costUSD = (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;

    return { inputTokens, outputTokens, totalTokens, costUSD };
  }

  async listModels() {
    return [
      { id: 'gemini-3.5-flash', name: 'gemini-3.5-flash (Mới nhất, Đa năng)', pricing: PRICING_PER_M_TOKENS['gemini-3.5-flash'] },
      { id: 'gemini-3.1-flash-lite', name: 'gemini-3.1-flash-lite (Nhẹ, Khuyên dùng)', pricing: PRICING_PER_M_TOKENS['gemini-3.1-flash-lite'] },
      { id: 'gemini-2.5-flash', name: 'gemini-2.5-flash (Thông minh, OCR tốt)', pricing: PRICING_PER_M_TOKENS['gemini-2.5-flash'] },
      { id: 'gemini-2.5-flash-lite', name: 'gemini-2.5-flash-lite (Siêu nhẹ, Tốc độ)', pricing: PRICING_PER_M_TOKENS['gemini-2.5-flash-lite'] },
      { id: 'gemini-2.5-pro', name: 'gemini-2.5-pro (Thông minh cao cấp)', pricing: PRICING_PER_M_TOKENS['gemini-2.5-pro'] },
    ];
  }

  async testConnection() {
    try {
      await this._validateConfig();
      const testModel = this.model || 'gemini-3.1-flash-lite';
      const testUrl = this._modelUrl(testModel, 'generateContent');

      const headers = await this._getHeaders();

      const generateResp = await fetch(testUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(this._buildProbeBody()),
        signal: AbortSignal.timeout(20000),
      });

      if (!generateResp.ok) {
        const errText = await generateResp.text();
        let errMsg = errText.slice(0, 200);
        try {
          const errJson = JSON.parse(errText);
          errMsg = errJson.error?.message || errMsg;
        } catch {}
        return {
          success: false,
          message: `Lỗi kết nối Vertex AI: ${errMsg}`,
        };
      }

      const probe = await readGeminiProbe(generateResp);
      if (probe) return { success: false, message: `Lỗi kết nối Vertex AI: ${probe}` };

      const modelsList = await this.listModels();
      return {
        success: true,
        message: 'Kết nối Vertex AI thành công!',
        models: modelsList,
      };
    } catch (err) {
      return { success: false, message: probeErrorMessage(err) };
    }
  }
}

module.exports = VertexAIProvider;

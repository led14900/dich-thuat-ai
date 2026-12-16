/**
 * gemini-api.js — Gemini API (Google AI Studio) Provider
 * Inherits from BaseProvider.
 */

const BaseProvider = require('./base-provider');

// Bản desktop dùng Gemini API (AI Studio) chủ yếu ở hạn mức miễn phí, và giá
// thật phụ thuộc gói của từng tài khoản: app không biết nên ghi 0 (chi phí
// trong Thống kê là "không tính", không phải ước tính). Website không dùng
// provider này; nó tính tiền theo bảng giá model riêng trong cơ sở dữ liệu.
const PRICING_PER_M_TOKENS = {
  'gemini-3.5-flash':       { input: 0.0, output: 0.0 },
  'gemini-3.1-flash-lite':  { input: 0.0, output: 0.0 },
  'gemini-2.5-flash':       { input: 0.0, output: 0.0 },
};

class GeminiAPIProvider extends BaseProvider {
  // Google caps a whole request at 20 MB including base64 overhead; 15 MB for the
  // page image leaves headroom for the prompt. Rarely reached at 2000px, but it
  // keeps an unusually dense page from failing the request outright.
  static MAX_IMAGE_BYTES = 15 * 1024 * 1024;

  constructor(apiKey = '', model = 'gemini-3.5-flash') {
    super(model || 'gemini-3.5-flash');
    this.apiKey = apiKey;
  }

  get providerName() {
    return 'Gemini API';
  }

  async _validateConfig() {
    if (!this.apiKey) {
      throw new Error('Gemini API Key chưa được cấu hình. Vui lòng nhập API Key.');
    }
    if (String(this.apiKey).startsWith('enc:')) {
      // Giải mã thất bại: không gửi chuỗi mã hoá lên Google làm API key.
      throw new Error('Không giải mã được Gemini API Key đã lưu. Vui lòng nhập lại API Key trong Cài đặt.');
    }
  }

  async _getHeaders() {
    // SECURITY: API key is sent via header, NOT in the URL query string.
    // This prevents key exposure in server logs, browser history, and DevTools Network tab.
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.apiKey,
    };
  }

  get streamGenerateUrl() {
    // No API key in URL — key is in 'x-goog-api-key' header
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(String(this.model).trim())}:streamGenerateContent?alt=sse`;
  }

  _extractUsageStats(responseData) {
    const usage = responseData?.usageMetadata || {};
    const inputTokens = usage.promptTokenCount || 0;
    // Token suy luận (thinking) cũng là token output.
    const outputTokens = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
    const totalTokens = usage.totalTokenCount || (inputTokens + outputTokens);

    return { inputTokens, outputTokens, totalTokens, costUSD: 0.0 };
  }

  async listModels() {
    try {
      if (!this.apiKey) throw new Error('API Key trống — vui lòng nhập API Key');

      return [
        { id: 'gemini-3.5-flash', name: 'gemini-3.5-flash (Mới nhất, Khuyên dùng)', pricing: PRICING_PER_M_TOKENS['gemini-3.5-flash'], limits: { rpm: 5, rpd: 20 } },
        { id: 'gemini-3.1-flash-lite', name: 'gemini-3.1-flash-lite (Nhẹ, Siêu tốc)', pricing: PRICING_PER_M_TOKENS['gemini-3.1-flash-lite'], limits: { rpm: 15, rpd: 500 } },
        { id: 'gemini-2.5-flash', name: 'gemini-2.5-flash (Thông minh, OCR tốt)', pricing: PRICING_PER_M_TOKENS['gemini-2.5-flash'], limits: { rpm: 5, rpd: 20 } },
      ];
    } catch (e) {
      console.warn('listModels error:', e.message);
      throw e;
    }
  }

  async testConnection() {
    try {
      if (!this.apiKey) throw new Error('API Key trống — vui lòng nhập API Key');
      // Chặn khoá chưa giải mã (enc:...) như lúc dịch: không gửi nó lên Google.
      await this._validateConfig();

      const testModel = this.model || 'gemini-3.5-flash';
      const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(String(testModel).trim())}:generateContent`;

      const generateResp = await fetch(testUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,  // SECURITY: key in header, not URL
        },
        body: JSON.stringify(this._buildProbeBody()),
        // 10 giây hay hết giờ khi mạng chậm hoặc model có suy luận.
        signal: AbortSignal.timeout(20000),
      });

      if (!generateResp.ok) {
        const errText = await generateResp.text();
        let errMsg = errText.slice(0, 200);

        try {
          const errJson = JSON.parse(errText);
          errMsg = errJson.error?.message || errMsg;
        } catch {}

        if (generateResp.status === 400 && errMsg.includes('API key not valid')) {
          throw new Error('API Key không hợp lệ. Vui lòng kiểm tra lại.');
        }

        return {
          success: false,
          message: `Lỗi kết nối Gemini API: ${errMsg}`,
        };
      }

      // HTTP 200 vẫn phải đúng là phản hồi sinh nội dung; đọc hết body để trả
      // kết nối về pool.
      const probe = await readGeminiProbe(generateResp);
      if (probe) return { success: false, message: `Lỗi kết nối Gemini API: ${probe}` };

      const modelsList = await this.listModels();

      return {
        success: true,
        message: 'Kết nối Gemini API thành công!',
        models: modelsList,
      };
    } catch (err) {
      return { success: false, message: probeErrorMessage(err) };
    }
  }
}

/** Đọc body của request thử generateContent. Trả chuỗi lỗi, hoặc null nếu ổn. */
async function readGeminiProbe(resp) {
  let text;
  try {
    text = await resp.text();
  } catch (e) {
    return `không đọc được phản hồi (${probeErrorMessage(e)})`;
  }
  try {
    const j = JSON.parse(text);
    if (j && (Array.isArray(j.candidates) || j.promptFeedback)) return null;
    if (j?.error) return j.error.message || 'máy chủ báo lỗi';
  } catch { /* không phải JSON */ }
  return 'phản hồi không đúng định dạng generateContent';
}

/** Lỗi hết giờ của AbortSignal.timeout có câu tiếng Anh thô: đổi sang câu dễ hiểu. */
function probeErrorMessage(err) {
  if (err?.name === 'TimeoutError') {
    return 'Máy chủ không phản hồi kịp (hết thời gian chờ). Kiểm tra mạng hoặc thử lại sau.';
  }
  return err?.message || String(err);
}

module.exports = GeminiAPIProvider;
module.exports.readGeminiProbe = readGeminiProbe;
module.exports.probeErrorMessage = probeErrorMessage;

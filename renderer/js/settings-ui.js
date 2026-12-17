/**
 * settings-ui.js — Settings view logic for AI Translate
 * Provider: Vertex AI (Gemini Enterprise), Gemini API (AI Studio) và endpoint
 * OpenAI Compatible.
 *
 * Flow:
 *   1. Nhập thông tin xác thực của provider đang chọn
 *   2. Bước 1 "Xác thực" → listModels → hiện danh sách model
 *   3. Bước 2 "Kiểm tra & Lưu" → testConnection với model đã chọn rồi lưu
 */
window.SettingsUI = (() => {

  // Complete list of GCP regions that support Vertex AI
  const VERTEX_REGIONS = [
    { value: 'global', label: 'global (Global Endpoint — Dynamic routing)' },
    { value: 'us-central1', label: 'us-central1 (Iowa, USA) — Khuyến nghị' },
    { value: 'us-east1', label: 'us-east1 (South Carolina, USA)' },
    { value: 'us-east4', label: 'us-east4 (Northern Virginia, USA)' },
    { value: 'us-east5', label: 'us-east5 (Columbus, USA)' },
    { value: 'us-south1', label: 'us-south1 (Dallas, USA)' },
    { value: 'us-west1', label: 'us-west1 (Oregon, USA)' },
    { value: 'us-west4', label: 'us-west4 (Las Vegas, USA)' },
    { value: 'northamerica-northeast1', label: 'northamerica-northeast1 (Montreal)' },
    { value: 'northamerica-northeast2', label: 'northamerica-northeast2 (Toronto)' },
    { value: 'southamerica-east1', label: 'southamerica-east1 (São Paulo)' },
    { value: 'europe-central2', label: 'europe-central2 (Warsaw)' },
    { value: 'europe-north1', label: 'europe-north1 (Finland)' },
    { value: 'europe-southwest1', label: 'europe-southwest1 (Madrid)' },
    { value: 'europe-west1', label: 'europe-west1 (Belgium)' },
    { value: 'europe-west2', label: 'europe-west2 (London)' },
    { value: 'europe-west3', label: 'europe-west3 (Frankfurt)' },
    { value: 'europe-west4', label: 'europe-west4 (Netherlands)' },
    { value: 'europe-west6', label: 'europe-west6 (Zurich)' },
    { value: 'europe-west8', label: 'europe-west8 (Milan)' },
    { value: 'europe-west9', label: 'europe-west9 (Paris)' },
    { value: 'me-central1', label: 'me-central1 (Doha)' },
    { value: 'me-west1', label: 'me-west1 (Tel Aviv)' },
    { value: 'asia-east1', label: 'asia-east1 (Taiwan)' },
    { value: 'asia-east2', label: 'asia-east2 (Hong Kong)' },
    { value: 'asia-northeast1', label: 'asia-northeast1 (Tokyo)' },
    { value: 'asia-northeast3', label: 'asia-northeast3 (Seoul)' },
    { value: 'asia-south1', label: 'asia-south1 (Mumbai)' },
    { value: 'asia-southeast1', label: 'asia-southeast1 (Singapore) 🇸🇬' },
    { value: 'asia-southeast2', label: 'asia-southeast2 (Jakarta)' },
    { value: 'australia-southeast1', label: 'australia-southeast1 (Sydney)' },
  ];

  // Preset base URLs for well-known OpenAI-compatible gateways
  const OPENAI_COMPATIBLE_PRESETS = [
    { value: 'https://api.airender.vn/v1', label: 'AI Render (api.airender.vn)' },
    { value: 'https://api.openai.com/v1', label: 'OpenAI (api.openai.com)' },
    { value: 'https://openrouter.ai/api/v1', label: 'OpenRouter' },
    { value: 'https://api.groq.com/openai/v1', label: 'Groq' },
    { value: 'https://api.deepseek.com/v1', label: 'DeepSeek (chỉ văn bản — chưa nhận ảnh PDF)' },
    { value: 'https://api.x.ai/v1', label: 'xAI (Grok)' },
    { value: 'https://api.mistral.ai/v1', label: 'Mistral' },
    { value: 'https://api.together.xyz/v1', label: 'Together AI' },
    { value: 'http://localhost:11434/v1', label: 'Ollama (local)' },
    { value: 'http://localhost:1234/v1', label: 'LM Studio (local)' },
  ];

  // Shared "Bước 1 — Xác thực" + "Bước 2 — Chọn model" markup used by every provider
  const STEPS_HTML = `
        <!-- STEP 1: Authenticate -->
        <div style="border:1px solid var(--border);border-radius:var(--radius-lg);padding:var(--space-md);margin-top:var(--space-md)">
          <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:var(--space-sm);text-transform:uppercase;letter-spacing:.05em">Bước 1 — Xác thực & Tải danh sách model</div>
          <div class="flex items-center gap-sm" style="flex-wrap:wrap">
            <button class="btn btn-primary" id="btn-authenticate">🔌 Xác thực</button>
            <span id="auth-result" class="text-sm"></span>
          </div>
        </div>

        <!-- STEP 2: Select Model (hidden until authenticated) -->
        <div id="step-model" style="border:1px solid var(--border);border-radius:var(--radius-lg);padding:var(--space-md);margin-top:var(--space-sm);display:none">
          <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:var(--space-sm);text-transform:uppercase;letter-spacing:.05em">Bước 2 — Chọn model</div>
          <div class="input-group" style="margin-bottom:var(--space-sm)">
            <select class="input" id="setting-model" aria-label="Chọn model AI"></select>
            <div id="setting-model-pricing" class="text-sm mt-sm text-accent" style="display:none; font-weight: 500;"></div>
            <input class="input mt-sm" type="text" id="setting-model-custom"
              placeholder="Nhập model ID tùy chỉnh..." style="display:none;margin-top:6px">
          </div>
          <div class="flex items-center gap-sm" style="flex-wrap:wrap">
            <button class="btn btn-primary" id="btn-test-save">✅ Kiểm tra & Lưu cài đặt</button>
            <span id="test-result" class="text-sm"></span>
          </div>
        </div>
  `;

  let currentSettings = {};
  // Đang Xác thực / Kiểm tra & Lưu: hai lượt chồng nhau thì lượt sau đọc
  // nhầm bản nháp của lượt trước làm "bản cũ" để khôi phục.
  let settingsBusy = false;
  // Project ID gần nhất được tự điền từ JSON: chỉ ghi đè ô Project ID khi nó
  // còn trống hoặc vẫn là giá trị tự điền đó (người dùng chưa sửa tay).
  let lastAutoProjectId = null;
  // Khoá đã lưu mà người dùng bấm "Xoá khoá đã lưu" (chưa lưu cài đặt). Main
  // không gửi khoá cho renderer, nên ô trống nghĩa là "giữ khoá cũ"; muốn xoá
  // thật phải gửi cờ riêng.
  const pendingClear = { vertexAI: false, geminiAPI: false, openaiCompatible: false };

  /**
   * Ô nhập khoá luôn để trống: main chỉ cho biết "đã có khoá" (hasApiKey /
   * hasServiceAccount), không trả lại khoá. Placeholder và nút Xoá cho người
   * dùng biết đang có khoá đã lưu, để trống là giữ nguyên.
   */
  function setupSecretField(block, inputId, { hasSecret, savedLabel, emptyPlaceholder }) {
    const input = document.getElementById(inputId);
    const clearBtn = document.getElementById(`${inputId}-clear`);
    pendingClear[block] = false;
    if (!input) return;
    input.value = '';
    const refresh = () => {
      const saved = hasSecret && !pendingClear[block];
      input.placeholder = saved ? savedLabel : emptyPlaceholder;
      if (clearBtn) clearBtn.style.display = saved ? '' : 'none';
    };
    clearBtn?.addEventListener('click', () => {
      pendingClear[block] = true;
      input.value = '';
      refresh();
      if (block === 'vertexAI') parseVertexJson('');
      UIManager.toast('Khoá đã lưu sẽ bị xoá khi bạn lưu cài đặt.', 'info');
    });
    refresh();
  }

  /** Gắn khoá trên form (nếu có) và cờ xoá vào khối cấu hình gửi cho main. */
  function withSecret(block, field, value, cfg) {
    const out = { ...cfg, [field]: value };
    if (!value && pendingClear[block]) {
      out[block === 'vertexAI' ? 'clearServiceAccount' : 'clearApiKey'] = true;
    }
    return out;
  }

  function setSettingsBusy(busy) {
    settingsBusy = busy;
    for (const id of ['btn-authenticate', 'btn-test-save', 'btn-save-settings', 'setting-ai-provider']) {
      const el = document.getElementById(id);
      if (el) el.disabled = busy;
    }
  }

  async function loadAndRender() {
    currentSettings = await window.api.settings.load();

    // Set active provider in the select element
    const providerSelect = document.getElementById('setting-ai-provider');
    if (providerSelect) {
      providerSelect.value = currentSettings.aiProvider || 'vertex-ai';
    }

    // renderApiKeySection() đã tự kiểm tra Service Account JSON đã lưu.
    renderApiKeySection();
    loadFormValues();
  }

  async function init() {
    await loadAndRender();
    bindEvents();
  }

  function renderApiKeySection() {
    const container = document.getElementById('apikey-content');
    if (!container) return;

    // Get current provider from select or currentSettings
    const providerSelect = document.getElementById('setting-ai-provider');
    const provider = providerSelect ? providerSelect.value : (currentSettings.aiProvider || 'vertex-ai');

    if (provider === 'vertex-ai') {
      const currentRegion = currentSettings.vertexAI?.region || 'global';
      // SECURITY: Do NOT inject dynamic values (serviceAccountJson, projectId) into innerHTML.
      // Values are assigned via DOM API after render to prevent XSS.
      container.innerHTML = `
        <div class="input-group">
          <label class="input-label" for="setting-vertex-sa">Service Account JSON</label>
          <div style="display: flex; flex-direction: column; gap: 8px; width: 100%;">
            <textarea class="input" id="setting-vertex-sa" rows="6"
              placeholder='{"type":"service_account","project_id":"...","client_email":"...","private_key":"..."}'
              style="font-family:var(--font-mono);font-size:11px; width:100%; resize:vertical;"></textarea>
            <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; width: 100%;">
              <span style="display:flex;gap:8px;flex-shrink:0">
                <button class="btn btn-secondary btn-sm" type="button" id="btn-upload-vertex-json">📁 Tải file JSON (Upload)</button>
                <button class="btn btn-secondary btn-sm" type="button" id="setting-vertex-sa-clear" style="display:none">✕ Xoá khoá đã lưu</button>
              </span>
              <span id="vertex-sa-status" style="font-size: 11px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 250px;"></span>
            </div>
          </div>
          <span class="text-xs text-muted mt-sm">Paste JSON trực tiếp — Project ID sẽ tự động điền. Khoá đã lưu không hiện lại ở đây; để trống là giữ nguyên.</span>
        </div>
        <div class="grid-2 mt-md" style="gap:var(--space-md)">
          <div class="input-group">
            <label class="input-label" for="setting-vertex-project">Project ID <span class="badge badge-blue" style="font-size:9px">Auto</span></label>
            <input class="input" id="setting-vertex-project" type="text"
              placeholder="my-gcp-project">
          </div>
          <div class="input-group">
            <label class="input-label" for="setting-vertex-region">Region</label>
            <select class="input" id="setting-vertex-region">
              ${VERTEX_REGIONS.map(r =>
        `<option value="${r.value}"${r.value === currentRegion ? ' selected' : ''}>${r.label}</option>`
      ).join('')}
            </select>
          </div>
        </div>

${STEPS_HTML}
      `;

      // SECURITY: Assign sensitive values via DOM API (not innerHTML) to prevent XSS
      const saInput = document.getElementById('setting-vertex-sa');
      setupSecretField('vertexAI', 'setting-vertex-sa', {
        hasSecret: !!currentSettings.vertexAI?.hasServiceAccount,
        savedLabel: 'Đã lưu Service Account — để trống để giữ nguyên, hoặc dán JSON mới để thay.',
        emptyPlaceholder: '{"type":"service_account","project_id":"...","client_email":"...","private_key":"..."}',
      });
      const projInput = document.getElementById('setting-vertex-project');
      if (projInput) projInput.value = currentSettings.vertexAI?.projectId || '';
      lastAutoProjectId = null;

      // Gắn bằng addEventListener thay cho oninput/onclick trong chuỗi HTML.
      saInput?.addEventListener('input', () => parseVertexJson(saInput.value));
      document.getElementById('btn-upload-vertex-json')?.addEventListener('click', uploadVertexJson);

      // Cấu hình đã lưu: main chỉ cho biết email của Service Account (không
      // gửi private key sang renderer). KHÔNG ghi đè Project ID đã lưu —
      // Service Account của project A có thể được cấp quyền dùng Vertex AI ở
      // project B.
      const savedEmail = currentSettings.vertexAI?.serviceAccountEmail;
      const statusEl = document.getElementById('vertex-sa-status');
      if (statusEl && currentSettings.vertexAI?.hasServiceAccount) {
        const text = savedEmail ? `✅ Đã lưu: ${savedEmail}` : '✅ Đã lưu Service Account';
        statusEl.textContent = text;
        statusEl.title = text;
        statusEl.style.color = 'var(--success)';
      }
    } else if (provider === 'gemini-api') {
      // SECURITY: Do NOT inject apiKey into innerHTML. Value assigned via DOM API after render.
      container.innerHTML = `
        <div class="input-group">
          <label class="input-label" for="setting-gemini-key">Gemini API Key (Google AI Studio)</label>
          <div class="flex items-center gap-sm" style="width:100%">
            <input class="input" id="setting-gemini-key" type="password"
              placeholder="AIzaSy..."
              style="font-family:var(--font-mono); font-size:13px; width:100%;">
            <button class="btn btn-secondary btn-sm" type="button" data-toggle-secret="setting-gemini-key" aria-label="Hiện/ẩn API key">👁</button>
            <button class="btn btn-secondary btn-sm" type="button" id="setting-gemini-key-clear" style="display:none;white-space:nowrap">✕ Xoá</button>
          </div>
        </div>

        <!-- Warning block for Free Tier Rate limits and Privacy -->
        <div class="card warning-card" style="margin-top: 16px; background: rgba(245, 158, 11, 0.05); border: 1px solid rgba(245, 158, 11, 0.2); padding: 12px; border-radius: var(--radius-md);">
          <div style="display: flex; gap: 8px; align-items: start;">
            <svg style="width: 20px; height: 20px; color: #f59e0b; flex-shrink: 0;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
            </svg>
            <div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.5;">
              <strong style="color: #f59e0b;">Lưu ý về Bản Free (AI Studio):</strong><br>
              • <strong>Bảo mật dữ liệu:</strong> Google có thể sử dụng dữ liệu/nội dung dịch của bạn để huấn luyện mô hình. Hãy tránh dịch tài liệu nhạy cảm.<br>
              • <strong>Rate Limit (RPM):</strong> Các model Free bị giới hạn lượt gọi mỗi phút (Ví dụ: 5 RPM cho Gemini 3.5 Flash, 15 RPM cho Gemini 3.1 Flash Lite).<br>
              • <strong>Khuyến nghị:</strong> Bạn <strong>bắt buộc phải chỉnh "Delay giữa các request" lên 5s hoặc 12s</strong> ở phần Xử lý để tránh lỗi quá tải 429.<br>
              • <strong>Mẹo dịch nhiều trang hơn:</strong> Hạn mức req/ngày được tính riêng cho từng model (Ví dụ: 20 req/ngày cho 3.5 Flash, 500 req/ngày cho 3.1 Flash Lite). Nếu hết hạn mức của một model (báo lỗi Quota), bạn có thể đổi sang model Free khác trong danh sách để tiếp tục dịch.
            </div>
          </div>
        </div>

${STEPS_HTML}
      `;

      setupSecretField('geminiAPI', 'setting-gemini-key', {
        hasSecret: !!currentSettings.geminiAPI?.hasApiKey,
        savedLabel: '•••••••• (đã lưu — để trống để giữ nguyên)',
        emptyPlaceholder: 'AIzaSy...',
      });
    } else if (provider === 'openai-compatible') {
      const cfg = currentSettings.openaiCompatible || {};

      // SECURITY: Do NOT inject baseUrl/apiKey/model into innerHTML — assigned via DOM API below.
      container.innerHTML = `
        <div class="input-group">
          <label class="input-label" for="setting-oai-baseurl">Base URL (endpoint OpenAI Compatible)</label>
          <input class="input" id="setting-oai-baseurl" type="text"
            placeholder="https://api.airender.vn/v1"
            style="font-family:var(--font-mono); font-size:13px; width:100%;">
          <span class="text-xs text-muted mt-sm">Nhập phần gốc, thường kết thúc bằng <code>/v1</code> — app tự nối <code>/chat/completions</code>. Dán nhầm cả đuôi cũng được, app sẽ tự cắt.</span>
          <div class="flex items-center gap-sm mt-sm" style="flex-wrap:wrap">
            <span class="text-xs text-muted">Chọn nhanh:</span>
            <select class="input" id="setting-oai-preset" style="max-width:260px;font-size:12px">
              <option value="">— Preset —</option>
              ${OPENAI_COMPATIBLE_PRESETS.map(p => `<option value="${p.value}">${p.label}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="input-group mt-md">
          <label class="input-label" for="setting-oai-key">API Key</label>
          <div class="flex items-center gap-sm" style="width:100%">
            <input class="input" id="setting-oai-key" type="password"
              placeholder="sk-..."
              style="font-family:var(--font-mono); font-size:13px; width:100%;">
            <button class="btn btn-secondary btn-sm" type="button" data-toggle-secret="setting-oai-key" aria-label="Hiện/ẩn API key">👁</button>
            <button class="btn btn-secondary btn-sm" type="button" id="setting-oai-key-clear" style="display:none;white-space:nowrap">✕ Xoá</button>
          </div>
          <span class="text-xs text-muted mt-sm">Gửi qua header <code>Authorization: Bearer</code>. Để trống nếu dùng server local (Ollama / LM Studio) không yêu cầu key.</span>
        </div>

        <div class="grid-2 mt-md" style="gap:var(--space-md)">
          <div class="input-group">
            <label class="input-label" for="setting-oai-price-in">Giá Input (USD / 1M tokens)</label>
            <input class="input" id="setting-oai-price-in" type="number" min="0" step="any" placeholder="0">
          </div>
          <div class="input-group">
            <label class="input-label" for="setting-oai-price-out">Giá Output (USD / 1M tokens)</label>
            <input class="input" id="setting-oai-price-out" type="number" min="0" step="any" placeholder="0">
          </div>
        </div>
        <span class="text-xs text-muted">Chỉ dùng để ước tính chi phí trong trang Thống kê. Để 0 nếu không cần.</span>

        <!-- Compatibility note -->
        <div class="card warning-card" style="margin-top: 16px; background: rgba(245, 158, 11, 0.05); border: 1px solid rgba(245, 158, 11, 0.2); padding: 12px; border-radius: var(--radius-md);">
          <div style="display: flex; gap: 8px; align-items: start;">
            <svg style="width: 20px; height: 20px; color: #f59e0b; flex-shrink: 0;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
            </svg>
            <div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.5;">
              <strong style="color: #f59e0b;">Lưu ý khi dùng endpoint tùy chỉnh:</strong><br>
              • Endpoint phải hỗ trợ <strong>streaming</strong> (<code>"stream": true</code>) theo chuẩn SSE của OpenAI.<br>
              • Để <strong>dịch file PDF</strong>, model phải nhận được ảnh (vision) — app gửi mỗi trang dưới dạng ảnh, tự thu nhỏ còn tối đa 2000px và nén JPEG để tránh vượt giới hạn dung lượng của endpoint.<br>
              • Nút <strong>Xác thực</strong> đọc danh sách model qua <code>GET /models</code>. Server không hỗ trợ endpoint này thì chọn <strong>"✍️ Tự nhập Model ID"</strong>.<br>
              • Dữ liệu dịch sẽ được gửi tới nhà cung cấp bạn cấu hình — cân nhắc với tài liệu nhạy cảm.
            </div>
          </div>
        </div>
${STEPS_HTML}
      `;

      // SECURITY: Assign values via DOM API (not innerHTML) to prevent XSS
      const urlInput = document.getElementById('setting-oai-baseurl');
      if (urlInput) urlInput.value = cfg.baseUrl || 'https://api.airender.vn/v1';
      const oaiKeyInput = document.getElementById('setting-oai-key');
      setupSecretField('openaiCompatible', 'setting-oai-key', {
        hasSecret: !!cfg.hasApiKey,
        savedLabel: '•••••••• (đã lưu — để trống để giữ nguyên)',
        emptyPlaceholder: 'sk-...',
      });
      const priceIn = document.getElementById('setting-oai-price-in');
      if (priceIn) priceIn.value = cfg.pricingInput || 0;
      const priceOut = document.getElementById('setting-oai-price-out');
      if (priceOut) priceOut.value = cfg.pricingOutput || 0;

      // API key đã lưu thuộc về endpoint đã lưu. Đổi sang máy chủ khác (khác
      // giao thức/host/port) mà vẫn giữ key cũ thì bước Xác thực sẽ gửi key đó
      // cho nhà cung cấp mới. Nên xoá ô key nếu nó vẫn là key cũ.
      // Theo dõi key ĐANG có trên form thuộc endpoint nào (không chụp cố định
      // cấu hình lúc render): sau khi lưu key mới rồi đổi endpoint lần nữa,
      // so với cấu hình cũ thì key mới lọt sang máy chủ khác.
      const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };
      let keyOrigin = originOf(cfg.baseUrl || 'https://api.airender.vn/v1');
      oaiKeyInput?.addEventListener('input', () => {
        keyOrigin = originOf(document.getElementById('setting-oai-baseurl')?.value.trim() || '');
      });
      const savedOrigin = keyOrigin;
      const guardKeyForEndpoint = () => {
        const keyEl = document.getElementById('setting-oai-key');
        const urlEl = document.getElementById('setting-oai-baseurl');
        if (!keyEl || !urlEl) return;
        const newOrigin = originOf(urlEl.value.trim());
        if (keyEl.value) {
          if (newOrigin !== keyOrigin) {
            keyEl.value = '';
            keyOrigin = newOrigin;
            UIManager.toast('Đã đổi endpoint — hãy nhập API key của endpoint mới.', 'info');
          }
        } else if (cfg.hasApiKey && newOrigin !== savedOrigin) {
          // Khoá đã lưu thuộc endpoint cũ: main sẽ không gửi nó sang máy chủ mới.
          UIManager.toast('Đã đổi endpoint — khoá đã lưu không dùng cho máy chủ mới, hãy nhập API key của endpoint mới.', 'info');
        }
      };
      urlInput?.addEventListener('change', guardKeyForEndpoint);

      // Sửa đơn giá sau khi đã xác thực thì dòng tóm tắt giá cũng đổi theo.
      const refreshPricing = () => {
        const sel = document.getElementById('setting-model');
        const stepModel = document.getElementById('step-model');
        if (sel && stepModel && stepModel.style.display !== 'none') onModelChange(sel);
      };
      priceIn?.addEventListener('input', refreshPricing);
      priceOut?.addEventListener('input', refreshPricing);

      // Preset dropdown fills the Base URL field
      document.getElementById('setting-oai-preset')?.addEventListener('change', (e) => {
        if (!e.target.value) return;
        const target = document.getElementById('setting-oai-baseurl');
        if (target) target.value = e.target.value;
        e.target.value = '';
        guardKeyForEndpoint();
      });
    }

    // Bind step buttons
    document.getElementById('btn-authenticate')?.addEventListener('click', authenticate);
    document.getElementById('btn-test-save')?.addEventListener('click', testAndSave);
    const modelSel = document.getElementById('setting-model');
    modelSel?.addEventListener('change', () => onModelChange(modelSel));

    // Nút hiện/ẩn API key: dán xong nhìn lại được xem đã đúng key chưa.
    container.querySelectorAll('[data-toggle-secret]').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.toggleSecret);
        if (input) input.type = input.type === 'password' ? 'text' : 'password';
      });
    });

    // Bước 2 ẩn cho tới khi Xác thực, nên cho biết ngay model đang được lưu.
    const configKey = provider === 'vertex-ai' ? 'vertexAI'
      : (provider === 'openai-compatible' ? 'openaiCompatible' : 'geminiAPI');
    const savedModel = currentSettings[configKey]?.model;
    const authResult = document.getElementById('auth-result');
    if (authResult && savedModel) {
      authResult.textContent = `Model đang lưu: ${savedModel}`;
      authResult.style.color = 'var(--text-muted)';
    }
  }

  // --- Model dropdown ---

  function populateModelDropdown(models) {
    const sel = document.getElementById('setting-model');
    if (!sel) return;

    // SECURITY: model IDs/names may come from a user-configured OpenAI-compatible endpoint
    // (GET /models) and are untrusted — escape before interpolating into innerHTML.
    const esc = UIManager.escapeHtml;
    sel.innerHTML =
      models.map(m =>
        `<option value="${esc(m.id)}" data-pricing="${esc(JSON.stringify(m.pricing || null))}" data-limits="${esc(JSON.stringify(m.limits || null))}">${esc(m.name)}</option>`
      ).join('') +
      `<option value="__custom__">✍️ Tự nhập Model ID...</option>`;

    // Auto-select saved model
    const provider = document.getElementById('setting-ai-provider')?.value || 'vertex-ai';
    let savedModel;
    if (provider === 'vertex-ai') {
      savedModel = currentSettings.vertexAI?.model || 'gemini-3.1-flash-lite';
    } else if (provider === 'openai-compatible') {
      savedModel = currentSettings.openaiCompatible?.model || '';
    } else {
      savedModel = currentSettings.geminiAPI?.model || 'gemini-3.5-flash';
    }

    // Reset deleted Gemini models to new default models (not applicable to custom endpoints)
    const deletedModels = ['gemini-2.0-flash', 'gemini-2.5-flash-lite', 'gemma-4-26b-a4b-it'];
    if (provider !== 'openai-compatible' && deletedModels.includes(savedModel)) {
      savedModel = provider === 'vertex-ai' ? 'gemini-3.1-flash-lite' : 'gemini-3.5-flash';
    }

    const customInput = document.getElementById('setting-model-custom');

    if (savedModel && models.find(m => m.id === savedModel)) {
      sel.value = savedModel;
      if (customInput) customInput.style.display = 'none';
    } else if (savedModel) {
      sel.value = '__custom__';
      if (customInput) { customInput.value = savedModel; customInput.style.display = ''; }
    } else if (models.length > 0) {
      sel.value = models[0].id;
      if (customInput) customInput.style.display = 'none';
    }

    // Trigger change to update pricing UI
    onModelChange(sel);
  }

  function onModelChange(sel) {
    const customInput = document.getElementById('setting-model-custom');
    if (customInput) customInput.style.display = sel.value === '__custom__' ? '' : 'none';

    const pricingEl = document.getElementById('setting-model-pricing');
    if (!pricingEl) return;

    if (sel.value === '__custom__') {
      pricingEl.style.display = 'none';
      return;
    }

    const provider = document.getElementById('setting-ai-provider')?.value || 'vertex-ai';
    const opt = sel.options[sel.selectedIndex];
    const pricingStr = opt?.getAttribute('data-pricing');
    const limitsStr = opt?.getAttribute('data-limits');

    if (provider === 'openai-compatible') {
      // Custom endpoints have no published price list — show whatever the user entered.
      const pIn = parseFloat(document.getElementById('setting-oai-price-in')?.value) || 0;
      const pOut = parseFloat(document.getElementById('setting-oai-price-out')?.value) || 0;
      pricingEl.innerHTML = (pIn || pOut)
        ? `Bảng giá (tự nhập): Đầu vào <strong>$${pIn}</strong>/1M tokens &#183; Đầu ra <strong>$${pOut}</strong>/1M tokens`
        : `Endpoint tùy chỉnh — chưa nhập đơn giá, chi phí sẽ hiển thị <strong>$0</strong> trong Thống kê.`;
      pricingEl.style.display = 'block';
      return;
    }

    if (provider === 'gemini-api') {
      let rpm = 5;
      let rpd = 20;

      if (limitsStr && limitsStr !== 'null') {
        try {
          const lim = JSON.parse(limitsStr);
          if (lim.rpm) rpm = lim.rpm;
          if (lim.rpd) rpd = lim.rpd;
        } catch { }
      } else {
        // Fallback guess limits for custom typed models (e.g. Pro is usually 2 RPM / 50 RPD in free tier)
        // '__custom__' đã return ở đầu hàm, nên ở đây luôn là model trong danh sách.
        const modelId = sel.value;
        if (modelId.toLowerCase().includes('pro')) {
          rpm = 2;
          rpd = 50;
        }
      }

      const pagesPerMin = Math.floor(rpm / 2);
      const pagesPerDay = Math.floor(rpd / 2);

      pricingEl.innerHTML = `Bảng giá: <strong>Miễn phí ($0.0)</strong> &#183; Hạn mức: <strong>${rpm} req/phút</strong> (~${pagesPerMin} trang/phút) &#183; <strong>${rpd.toLocaleString()} req/ngày</strong> (~${pagesPerDay} trang/ngày)`;
      pricingEl.style.display = 'block';
    } else if (pricingStr && pricingStr !== 'null') {
      try {
        const p = JSON.parse(pricingStr);
        pricingEl.innerHTML = `Bảng giá: Đầu vào <strong>$${p.input}</strong>/1M tokens &#183; Đầu ra <strong>$${p.output}</strong>/1M tokens`;
        pricingEl.style.display = 'block';
      } catch { pricingEl.style.display = 'none'; }
    } else {
      pricingEl.style.display = 'none';
    }
  }

  // --- Parse & Upload SA JSON ---

  function parseVertexJson(jsonText, { autoFillProject = true } = {}) {
    const ta = document.getElementById('setting-vertex-sa');
    const statusEl = document.getElementById('vertex-sa-status');
    // Thông báo bị cắt bằng "..." khi dài: rê chuột vào xem được đủ.
    const setStatus = (text, color) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.title = text;
      statusEl.style.color = color;
    };
    if (!jsonText?.trim()) {
      if (ta) { ta.style.borderColor = ''; ta.title = ''; }
      setStatus('', '');
      return;
    }
    try {
      const sa = JSON.parse(jsonText);
      // "null", "123", "[]" vẫn là JSON hợp lệ nhưng không phải Service Account.
      if (!sa || typeof sa !== 'object' || Array.isArray(sa)) throw new Error('not an object');

      // Auto-fill project ID — chỉ khi ô còn trống hoặc vẫn là giá trị tự điền
      // lần trước, không đè Project ID người dùng tự nhập.
      if (autoFillProject && typeof sa.project_id === 'string' && sa.project_id) {
        const el = document.getElementById('setting-vertex-project');
        if (el && (!el.value.trim() || el.value === lastAutoProjectId)) {
          el.value = sa.project_id;
          lastAutoProjectId = sa.project_id;
        }
      }

      // Validate required fields
      const required = ['type', 'project_id', 'client_email', 'private_key'];
      const missing = required.filter(k => !sa[k]);

      if (missing.length > 0) {
        if (ta) {
          ta.style.borderColor = 'var(--danger)';
          ta.title = `⚠️ Thiếu: ${missing.join(', ')}`;
        }
        setStatus(`⚠️ Thiếu trường: ${missing.join(', ')}`, 'var(--danger)');
      } else if (sa.type !== 'service_account') {
        if (ta) {
          ta.style.borderColor = 'var(--danger)';
          ta.title = '⚠️ type phải là "service_account"';
        }
        setStatus('⚠️ type phải là "service_account"', 'var(--danger)');
      } else {
        // Valid
        if (ta) {
          ta.style.borderColor = 'var(--success)';
          ta.title = `✅ Service Account: ${sa.client_email}`;
        }
        // SECURITY: project_id lấy từ file JSON người dùng tải lên — dùng
        // textContent (trong setStatus), không đưa vào innerHTML.
        setStatus(`✅ JSON hợp lệ (GCP Project: ${String(sa.project_id)})`, 'var(--success)');
      }
    } catch {
      // JSON not complete or invalid
      if (jsonText.trim().length > 5) {
        if (ta) {
          ta.style.borderColor = 'var(--danger)';
          ta.title = '⚠️ JSON không hợp lệ';
        }
        setStatus('⚠️ JSON không hợp lệ', 'var(--danger)');
      } else {
        // Đang gõ dở vài ký tự: xoá trạng thái cũ, đừng giữ "✅ hợp lệ".
        if (ta) { ta.style.borderColor = ''; ta.title = ''; }
        setStatus('', '');
      }
    }
  }

  // Service Account JSON chỉ vài KB; chọn nhầm file lớn thì đọc vào textarea
  // và JSON.parse sẽ treo giao diện.
  const MAX_SA_JSON_BYTES = 256 * 1024;

  function uploadVertexJson() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > MAX_SA_JSON_BYTES) {
        UIManager.toast('File quá lớn — Service Account JSON thường chỉ vài KB.', 'error');
        return;
      }
      try {
        const text = await file.text();
        const ta = document.getElementById('setting-vertex-sa');
        if (ta) { ta.value = text; parseVertexJson(text); }
      } catch (err) {
        UIManager.toast(`Không đọc được file: ${err.message}`, 'error');
      }
    };
    input.click();
  }

  // --- Form values ---

  function loadFormValues() {
    const s = currentSettings;
    const q = id => document.getElementById(id);
    if (q('setting-dpi')) q('setting-dpi').value = s.dpi || 300;
    if (q('setting-concurrent')) q('setting-concurrent').value = s.concurrentPages || 2;
    if (q('setting-request-delay')) q('setting-request-delay').value = s.requestDelaySec ?? 2;
    if (q('setting-font')) q('setting-font').value = s.outputFont || 'Times New Roman';
    if (q('setting-pagesize')) q('setting-pagesize').value = s.pageSize || 'A4';
    if (q('setting-fontsize')) q('setting-fontsize').value = s.outputFontSize || 12;
    const mode = s.translateMode || (s.bilingual !== false ? 'bilingual' : 'clean');
    if (q('setting-translate-mode')) q('setting-translate-mode').value = mode;
    updateTranslateModeDesc();
  }

  /** Mô tả dưới ô chọn phải đổi theo chế độ, không thì nó mô tả sai hai chế độ kia. */
  function updateTranslateModeDesc() {
    const el = document.getElementById('translate-mode-desc');
    if (!el) return;
    const descs = {
      'bilingual': 'Mỗi đoạn văn gốc sẽ kèm bản dịch ngay bên dưới',
      'two-column': 'File Word xuất ra dạng 2 cột: trái bản gốc, phải bản dịch, từng đoạn ngang hàng nhau. Bôi đen dọc một cột để copy riêng cột đó. Chữ trong bảng nhỏ hơn 2pt so với cỡ bạn chọn vì mỗi cột chỉ rộng nửa trang.',
      'clean': 'Chỉ có bản dịch, không kèm văn bản gốc',
    };
    const mode = document.getElementById('setting-translate-mode')?.value || 'bilingual';
    el.textContent = descs[mode] || descs['bilingual'];
  }

  function bindEvents() {
    document.getElementById('btn-save-settings')?.addEventListener('click', saveSettings);
    document.getElementById('setting-translate-mode')?.addEventListener('change', updateTranslateModeDesc);
    document.getElementById('setting-ai-provider')?.addEventListener('change', () => {
      renderApiKeySection();
    });
  }

  // --- Save settings ---

  /**
   * Dựng cấu hình từ form. Nền là cài đặt MỚI NHẤT trên đĩa chứ không phải bản
   * đọc lúc mở trang Cài đặt: trong lúc đó app có thể đã ghi recentFiles, ngôn
   * ngữ đích, mẫu prompt... và lưu bản cũ đè lên sẽ làm mất chúng.
   */
  async function buildSettingsFromForm() {
    const q = id => document.getElementById(id);
    const latest = await window.api.settings.load();
    const s = { ...currentSettings, ...latest };
    const provider = q('setting-ai-provider')?.value || 'vertex-ai';
    s.aiProvider = provider;

    // The model dropdown only exists after "Xác thực" populated it. When the user saves
    // other settings before authenticating, fall back to the model already stored for this
    // provider — otherwise we would wipe a working configuration with an empty string.
    const providerConfigKey = provider === 'vertex-ai'
      ? 'vertexAI'
      : (provider === 'openai-compatible' ? 'openaiCompatible' : 'geminiAPI');
    // Đọc từ bản mới nhất (s), và chỉ lấy model chung cũ khi KHÔNG đổi provider
    // — không thì model của Vertex lọt sang cấu hình OpenAI Compatible.
    const storedModel = s[providerConfigKey]?.model
      || (provider === latest.aiProvider ? s.model : '') || '';

    let modelValue = q('setting-model')?.value;
    if (modelValue === '__custom__') modelValue = q('setting-model-custom')?.value;
    modelValue = (modelValue || '').trim() || storedModel;
    s.model = modelValue || s.model;

    // Ô số ngoài <form> nên min="0" không chặn được số âm: tự kẹp ở đây.
    const nonNeg = (v) => Math.max(0, parseFloat(v) || 0);
    s.dpi = Math.max(1, parseInt(q('setting-dpi')?.value) || 300);
    s.concurrentPages = Math.max(1, parseInt(q('setting-concurrent')?.value) || 2);
    s.requestDelaySec = nonNeg(q('setting-request-delay')?.value);
    // Ngôn ngữ nguồn/đích chọn ở màn hình Xem trước, trang Cài đặt không có ô
    // nào cho chúng nên giữ nguyên. Chuỗi rỗng là "Không dịch" — dùng ?? để
    // không biến nó thành Tiếng Việt.
    s.sourceLanguage = latest.sourceLanguage || 'auto';
    s.translateLanguage = latest.translateLanguage ?? 'Tiếng Việt';
    s.translateMode = q('setting-translate-mode')?.value || 'bilingual';
    // Cờ cũ cho bản trước 1.2.5: "2 cột" cũng là song ngữ, không phải bản dịch trơn.
    s.bilingual = s.translateMode !== 'clean';
    s.outputFont = q('setting-font')?.value || 'Times New Roman';
    s.pageSize = q('setting-pagesize')?.value || 'A4';
    s.outputFontSize = Math.max(1, parseInt(q('setting-fontsize')?.value) || 12);

    // Preserve prompt template state
    s.customPrompt = latest.customPrompt || '';
    s.activePromptTemplate = latest.activePromptTemplate || 'default';

    if (provider === 'vertex-ai') {
      // Ô khoá trống = giữ khoá đã lưu (main tự ghép lại), trừ khi đã bấm Xoá.
      s.vertexAI = withSecret('vertexAI', 'serviceAccountJson', q('setting-vertex-sa')?.value?.trim() || '', {
        projectId: q('setting-vertex-project')?.value?.trim() || '',
        region: q('setting-vertex-region')?.value || 'global',
        model: modelValue || '',
      });
    } else if (provider === 'openai-compatible') {
      s.openaiCompatible = withSecret('openaiCompatible', 'apiKey', q('setting-oai-key')?.value?.trim() || '', {
        ...s.openaiCompatible,
        baseUrl: q('setting-oai-baseurl')?.value?.trim() || '',
        model: modelValue || '',
        pricingInput: nonNeg(q('setting-oai-price-in')?.value),
        pricingOutput: nonNeg(q('setting-oai-price-out')?.value),
      });
    } else {
      s.geminiAPI = withSecret('geminiAPI', 'apiKey', q('setting-gemini-key')?.value?.trim() || '', {
        model: modelValue || '',
      });
    }

    return { s, modelValue };
  }

  /**
   * Sau khi lưu: đọc lại bản đã che từ main và làm trống các ô khoá (khoá vừa
   * nhập không nằm lại trên form/biến của renderer; placeholder báo "đã lưu").
   */
  async function refreshAfterSave() {
    currentSettings = await window.api.settings.load();
    // Ô "Định dạng bản dịch" ở màn Xem trước đi theo cài đặt vừa lưu.
    window.App?.syncPreviewTranslateMode?.(currentSettings);
    const v = currentSettings.vertexAI || {};
    const sa = document.getElementById('setting-vertex-sa');
    if (sa) {
      setupSecretField('vertexAI', 'setting-vertex-sa', {
        hasSecret: !!v.hasServiceAccount,
        savedLabel: 'Đã lưu Service Account — để trống để giữ nguyên, hoặc dán JSON mới để thay.',
        emptyPlaceholder: '{"type":"service_account","project_id":"...","client_email":"...","private_key":"..."}',
      });
      sa.style.borderColor = '';
    }
    for (const [block, id] of [['geminiAPI', 'setting-gemini-key'], ['openaiCompatible', 'setting-oai-key']]) {
      if (!document.getElementById(id)) continue;
      setupSecretField(block, id, {
        hasSecret: !!currentSettings[block]?.hasApiKey,
        savedLabel: '•••••••• (đã lưu — để trống để giữ nguyên)',
        emptyPlaceholder: block === 'geminiAPI' ? 'AIzaSy...' : 'sk-...',
      });
    }
  }

  async function saveSettings() {
    if (settingsBusy) return;
    try {
      const { s } = await buildSettingsFromForm();
      const ok = await window.api.settings.save(s);
      if (ok === false) throw new Error('không ghi được file cài đặt');
      await refreshAfterSave();

      // Update provider badge
      window.App?.updateProviderBadge?.();

      UIManager.toast('Đã lưu cài đặt!', 'success');
    } catch (err) {
      // Lỗi ghi file / IPC: báo ra, đừng để người dùng tưởng đã lưu.
      UIManager.toast(`Không lưu được cài đặt: ${err.message}`, 'error');
    }
  }

  // --- STEP 1: Authenticate & load models ---

  async function authenticate() {
    if (settingsBusy) return;
    setSettingsBusy(true);
    try {
      await authenticateInner();
    } finally {
      setSettingsBusy(false);
    }
  }

  async function authenticateInner() {
    const resultEl = document.getElementById('auth-result');
    if (!resultEl) return;
    resultEl.textContent = '⏳ Đang kết nối...';
    resultEl.style.color = 'var(--text-muted)';

    const q = id => document.getElementById(id);
    const provider = q('setting-ai-provider')?.value || 'vertex-ai';
    // Gửi bản nháp trên form cho main dùng TẠM khi gọi listModels — không ghi
    // xuống đĩa. Ô khoá trống thì main dùng khoá đã lưu. Trước đây phải lưu
    // bản nháp rồi khôi phục bản cũ, nên renderer phải cầm được khoá thật.
    let res;
    try {
      const { s: draft } = await buildSettingsFromForm();
      res = await window.api.ai.listModels({ provider, draft });
    } catch (e) {
      resultEl.textContent = `❌ ${e.message}`;
      resultEl.style.color = 'var(--danger)';
      return;
    }

    {
      if (res.success) {
        resultEl.textContent = `✅ Kết nối thành công, đã lấy danh sách model!`;
        resultEl.style.color = 'var(--success)';

        const models = res.models || [];
        if (models.length > 0) {
          populateModelDropdown(models);
          UIManager.toast(`Xác thực thành công! ${models.length} model khả dụng.`, 'success');
        } else {
          populateModelDropdown([]);
          UIManager.toast('Xác thực OK nhưng không lấy được danh sách model. Hãy tự nhập Model ID.', 'warning');
        }

        const stepModel = document.getElementById('step-model');
        if (stepModel) stepModel.style.display = '';
      } else {
        resultEl.textContent = `❌ ${res.message}`;
        resultEl.style.color = 'var(--danger)';

        const stepModel = document.getElementById('step-model');
        // Endpoint OpenAI Compatible thường không có GET /models: vẫn mở bước
        // 2 để tự nhập model — bước 2 tự lưu cấu hình trên form rồi kiểm tra.
        if (provider === 'openai-compatible') {
          // Many self-hosted / gateway endpoints do not expose GET /models.
          // Keep step 2 usable so the user can type the Model ID by hand.
          resultEl.textContent = `⚠️ Không lấy được danh sách model (${res.message}). Hãy tự nhập Model ID bên dưới.`;
          resultEl.style.color = 'var(--warning)';
          populateModelDropdown([]);
          if (stepModel) stepModel.style.display = '';
        } else if (stepModel) {
          stepModel.style.display = 'none';
        }
      }
    }
  }

  // --- STEP 2: Test selected model & save ---

  async function testAndSave() {
    if (settingsBusy) return;
    setSettingsBusy(true);
    try {
      await testAndSaveInner();
    } finally {
      setSettingsBusy(false);
    }
  }

  async function testAndSaveInner() {
    const resultEl = document.getElementById('test-result');
    if (!resultEl) return;
    resultEl.textContent = '⏳ Đang kiểm tra model...';
    resultEl.style.color = 'var(--text-muted)';

    let modelValue = document.getElementById('setting-model')?.value || '';
    if (modelValue === '__custom__') {
      modelValue = document.getElementById('setting-model-custom')?.value || '';
    }
    // Model ID dán vào hay dính khoảng trắng: bản lưu đã trim thì bản đem đi
    // kiểm tra cũng phải trim, và toàn khoảng trắng là chưa chọn.
    modelValue = modelValue.trim();

    if (!modelValue) {
      resultEl.textContent = '⚠️ Chưa chọn model';
      resultEl.style.color = 'var(--warning)';
      return;
    }

    const provider = document.getElementById('setting-ai-provider')?.value || 'vertex-ai';

    // Kiểm tra ĐÚNG cấu hình đang có trên form (kể cả key/URL/JSON vừa sửa sau
    // bước Xác thực), rồi mới lưu. Bản nháp chỉ được main dùng tạm cho lần
    // kiểm tra; kiểm tra hỏng thì cấu hình đã lưu không hề bị đụng tới.
    try {
      const { s: draft } = await buildSettingsFromForm();
      const res = await window.api.ai.testConnection({ provider: provider, model: modelValue, draft });
      if (res.success) {
        const saved = await window.api.settings.save(draft);
        if (saved === false) throw new Error('Kiểm tra được nhưng không ghi được file cài đặt');
        await refreshAfterSave();
        window.App?.updateProviderBadge?.();
        resultEl.textContent = `✅ Đã lưu! Model: ${modelValue}`;
        resultEl.style.color = 'var(--success)';
        UIManager.toast('Đã lưu cài đặt!', 'success');
      } else {
        resultEl.textContent = `❌ ${res.message}`;
        resultEl.style.color = 'var(--danger)';
      }
    } catch (e) {
      resultEl.textContent = `❌ ${e.message}`;
      resultEl.style.color = 'var(--danger)';
    }
  }

  return { init, loadAndRender, parseVertexJson, uploadVertexJson, onModelChange };
})();

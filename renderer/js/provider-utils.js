/**
 * provider-utils.js — Shared helpers for resolving the active AI provider
 *
 * Provider-specific settings live in their own sub-object (vertexAI / geminiAPI /
 * openaiCompatible), while `settings.model` is only a legacy global fallback.
 * Every caller that needs "which model is actually active?" must go through
 * resolveProviderModel() so adding a provider stays a one-place change.
 */
window.ProviderUtils = (() => {

  const PROVIDER_META = {
    'vertex-ai': { label: 'Gemini Enterprise', color: '#c8502d', configKey: 'vertexAI' },       // brand terracotta
    'gemini-api': { label: 'Gemini API', color: '#f97316', configKey: 'geminiAPI' },            // orange
    'openai-compatible': { label: 'OpenAI Compatible', color: '#10a37f', configKey: 'openaiCompatible' }, // teal
  };

  const DEFAULT_PROVIDER = 'vertex-ai';

  function getProviderId(settings) {
    const id = settings?.aiProvider;
    // hasOwnProperty: tên như 'constructor', 'toString' có sẵn trên prototype
    // của mọi object, kiểm tra kiểu PROVIDER_META[id] sẽ nhận nhầm.
    return Object.prototype.hasOwnProperty.call(PROVIDER_META, id) ? id : DEFAULT_PROVIDER;
  }

  function getProviderMeta(settings) {
    return PROVIDER_META[getProviderId(settings)];
  }

  /**
   * Model ID currently active for the selected provider.
   * Falls back to the legacy global `settings.model` when the sub-object has none.
   */
  function resolveProviderModel(settings) {
    const meta = getProviderMeta(settings);
    // settings.model là model chung từ thời chỉ có Vertex AI: chỉ dùng làm dự
    // phòng cho Vertex, không thì model Gemini cũ hiện (và được ghi vào Lịch
    // sử) như thể là model của endpoint OpenAI Compatible.
    const legacy = getProviderId(settings) === DEFAULT_PROVIDER ? settings?.model : '';
    return settings?.[meta.configKey]?.model || legacy || '';
  }

  return { PROVIDER_META, getProviderId, getProviderMeta, resolveProviderModel };
})();

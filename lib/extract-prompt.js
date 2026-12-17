/**
 * extract-prompt.js — khung chung của prompt đọc trang (ảnh → Markdown) và
 * nhãn giữ chỗ dùng trong bản trích xuất.
 *
 * Trước đây câu mở đầu, 10 quy tắc nền và dòng xử lý trang trắng bị chép
 * nguyên văn vào DEFAULT_EXTRACT_PROMPT và 18 mẫu chuyên ngành: sửa một quy
 * tắc phải sửa 19 chỗ (và đã lệch nhau), mỗi trang gửi kèm ~500 token lặp lại.
 * Giờ mọi prompt dựng từ buildExtractPrompt(); mẫu chuyên ngành chỉ khai báo
 * phần riêng.
 */

/**
 * Nhãn giữ chỗ. Bước trích xuất giữ NGUYÊN ngôn ngữ của tài liệu, nên nhãn là
 * tiếng Anh trung lập (trước đây ép nhãn tiếng Việt "[Trang trắng]",
 * "[Hình ảnh: …]" vào bản trích xuất của tài liệu tiếng Nhật, tiếng Đức...).
 * Nhãn hình ảnh nằm trong nội dung nên được dịch cùng bước dịch.
 */
const BLANK_PAGE_LABEL = '[BLANK PAGE]';
const IMAGE_LABEL_PREFIX = '[IMAGE:';
// Nhãn hiển thị cho trang trắng ở kết quả (giao diện tiếng Việt).
const BLANK_PAGE_DISPLAY = '[Trang trắng]';

// Nhận cả nhãn cũ "[Trang trắng]": bản trích xuất đã lưu trước khi đổi nhãn
// (job đang chạy dở, "Dịch tiếp") vẫn được coi là trang trắng.
const BLANK_PAGE_RE = /^\s*\[\s*(?:BLANK\s*PAGE|Trang trắng)\s*\]\s*$/i;

/** Bản trích xuất chỉ là nhãn trang trắng (nhãn mới hoặc cũ). */
function isBlankPageMarker(text) {
  return typeof text === 'string' && BLANK_PAGE_RE.test(text);
}

/**
 * Dựng prompt đọc trang.
 * @param {object} [o]
 * @param {string} [o.domain] chuyên ngành, vd "MEDICAL documents"
 * @param {string} [o.rulesTitle] tiêu đề khối quy tắc riêng, vd "MEDICAL"
 * @param {string[]} [o.rules] quy tắc riêng của chuyên ngành
 * @param {string} [o.images] loại hình ảnh cần mô tả (vd "photos or logos")
 * @param {string} [o.imageNote] chú thích thêm cho quy tắc hình ảnh
 * @param {string} [o.headings] quy tắc tiêu đề thay cho mặc định
 * @param {boolean} [o.pageFurniture=true] có giữ số trang/header/footer không
 */
function buildExtractPrompt(o = {}) {
  const who = o.domain ? ` for ${o.domain}` : '';
  const images = o.images || 'images, charts, or diagrams';
  const base = [
    'Extract ALL text visible on the page, character by character',
    o.headings || 'Use Markdown headings: # for H1, ## for H2, ### for H3, etc.',
    'Recreate tables with Markdown table syntax (| col1 | col2 |)',
    'Preserve ordered (1. 2. 3.) and unordered (- item) lists',
    'Use **bold** and *italic* for emphasized text',
    'Preserve paragraph breaks with blank lines',
    `For ${images}: write ${IMAGE_LABEL_PREFIX} short description]${o.imageNote ? `; ${o.imageNote}` : ''}`,
    ...(o.pageFurniture === false ? [] : ['For page numbers, headers, footers: include them as-is']),
    'Do NOT add explanations, commentary, or preamble',
    'Output ONLY the Markdown content (do NOT wrap the whole output in a code fence)',
  ];
  let out = `You are a document extraction specialist${who}. Extract the content of this document page image into structured Markdown format, keeping the original language (do NOT translate).

CRITICAL RULES — follow exactly:
${base.map((r, i) => `${i + 1}. ${r}`).join('\n')}`;
  if (o.rules && o.rules.length) {
    out += `\n\n${o.rulesTitle || 'DOMAIN'}-SPECIFIC RULES:\n${o.rules.map(r => `- ${r}`).join('\n')}`;
  }
  return `${out}\n\nIf the page is blank, output: ${BLANK_PAGE_LABEL}`;
}

const DEFAULT_EXTRACT_PROMPT = buildExtractPrompt();

module.exports = {
  buildExtractPrompt,
  DEFAULT_EXTRACT_PROMPT,
  BLANK_PAGE_LABEL,
  BLANK_PAGE_DISPLAY,
  IMAGE_LABEL_PREFIX,
  BLANK_PAGE_RE,
  isBlankPageMarker,
};

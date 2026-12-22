/** Tính và ước tính phí AI. Không đụng database: form dịch dùng chung để báo giá ngay trong trình duyệt. */

function costMicro(inputTokens, outputTokens, inPricePerM, outPricePerM) {
  const raw = (inputTokens || 0) * inPricePerM + (outputTokens || 0) * outPricePerM;
  // Giá là số thực: 100 × 0,07 = 7,000000000000001 thì Math.ceil ra 8. Cắt sai số dấu phẩy động
  // (giữ 12 chữ số có nghĩa) trước khi làm tròn lên để không thu thừa 1 micro mỗi trang.
  return Math.ceil(Number(raw.toPrecision(12)));
}

// ── Ước tính chi phí trước khi dịch ───────────────────────────────────────
//
// Chỉ để hiển thị. Tiền thật trừ theo usage API trả về sau mỗi trang.
// Mỗi trang PDF/ảnh = 2 lượt gọi: đọc ảnh → Markdown, rồi dịch Markdown.
// Số liệu dưới là mức trung bình một trang A4 chữ dày, đã gồm token suy nghĩ ở mức thấp.
const EST = {
  page: { input: 1800 + 1400, output: 1200 + 1600 },
  // Văn bản: ~4 ký tự / token với tiếng Anh, tiếng Việt tốn hơn. Lấy 3 cho an toàn.
  charsPerToken: 3,
  // Song ngữ so với chỉ bản dịch: model chỉ trả bản dịch kèm số khối, không chép lại bản gốc. Đo 12/2026 trên
  // 5 loại trang × 2 model (Gemini, GPT): PDF/ảnh gấp 0,98–1,23 lần, riêng lượt dịch gấp 0,95–1,4 lần.
  bilingual: { page: 1.15, text: 1.25 },
};

function estimateMicro({ kind, units, chars, bilingual, model }) {
  let inTok, outTok;
  if (kind === 'pdf' || kind === 'image') {
    inTok = EST.page.input * units;
    outTok = EST.page.output * units * (bilingual ? EST.bilingual.page : 1);
  } else {
    const t = Math.ceil((chars || 0) / EST.charsPerToken);
    inTok = t + 400 * units;
    outTok = t * (bilingual ? EST.bilingual.text : 1) * 1.1 + 300 * units;
  }
  return costMicro(inTok, outTok, model.input_price_per_m, model.output_price_per_m);
}

module.exports = { costMicro, estimateMicro };

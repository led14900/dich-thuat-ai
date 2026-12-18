/**
 * prompt-templates.js
 * Preset prompt templates for different document translation contexts.
 *
 * Mỗi mẫu chỉ khai báo phần riêng của chuyên ngành; khung chung (10 quy tắc
 * nền, nhãn hình ảnh/trang trắng) nằm ở extract-prompt.js. Danh sách quy tắc
 * riêng đã bỏ các ví dụ liệt kê thừa (quy tắc 1 "chép đủ mọi chữ" đã bao hàm),
 * chỉ giữ điều thật sự khác biệt của từng loại tài liệu — prompt này đi kèm
 * MỖI trang nên mỗi token thừa nhân với số trang.
 *
 * Hình dạng xuất ra giữ như cũ: mảng { id, name, prompt, builtin } (name vẫn
 * có emoji ở đầu cho giao diện cũ), thêm các trường tuỳ chọn:
 *   icon  — emoji tách riêng, label — tên không emoji (trình đọc màn hình, tìm kiếm),
 *   group — nhóm để giao diện phân mục, description — mô tả một dòng,
 *   translateHint — một dòng chuyên ngành (15–25 token) cho bước DỊCH (web gửi
 *   kèm mỗi trang/đoạn; mẫu mặc định không có). Bước đọc ảnh giữ nguyên văn
 *   nên thuật ngữ chuyên ngành chỉ có tác dụng ở bước dịch.
 */

const { buildExtractPrompt } = require('./extract-prompt');

const GROUP = {
  general: 'Phổ thông',
  science: 'Y tế & Khoa học',
  business: 'Kinh doanh & Pháp lý',
  industry: 'Kỹ thuật & Công nghiệp',
};

/** [id, icon, label, group, description, cấu hình prompt | null] */
const PRESETS = [
  ['default', '📄', 'Mặc định (Đa năng)', GROUP.general, 'Phù hợp hầu hết tài liệu thông thường', null],
  ['medical', '🏥', 'Tài liệu Y khoa', GROUP.science, 'Bệnh án, đơn thuốc, kết quả xét nghiệm', {
    translateHint: 'Domain: medical. Use standard clinical terminology of the target language; keep drug names and abbreviations exact.',
    domain: 'MEDICAL documents', rulesTitle: 'MEDICAL',
    rules: [
      'Keep medical terminology, drug names with strengths, diagnostic codes (e.g., ICD-10), dosages, lab values and abbreviations EXACTLY as written; never simplify or expand them',
      'Preserve the structure of medical forms, prescriptions, and clinical notes',
    ],
  }],
  ['legal', '⚖️', 'Hợp đồng Pháp lý', GROUP.business, 'Hợp đồng, văn bản luật, quyết định', {
    translateHint: 'Domain: legal/contract. Use standard legal terminology of the target language; keep defined terms consistent; keep clause numbering.',
    domain: 'LEGAL documents', rulesTitle: 'LEGAL',
    rules: [
      'Preserve clause numbering EXACTLY (1.1, 2.a, Article 5, Điều 5, Khoản 3) and the clause hierarchy',
      'Keep cross-references, defined terms (with their capitalization), and legal terms in their original language exactly',
      'Keep signature blocks, dates, witness sections, stamps, footnotes, and marginal notes',
    ],
  }],
  ['scientific', '🔬', 'Bài báo Khoa học', GROUP.science, 'Bài báo, luận văn, báo cáo nghiên cứu', {
    translateHint: 'Domain: scientific paper. Use established scientific terminology; keep citations and notation exact.',
    domain: 'SCIENTIFIC PAPERS', rulesTitle: 'SCIENTIFIC',
    images: 'charts, figures, or diagrams', imageNote: 'describe what the chart/figure shows',
    rules: [
      'Preserve citations ([1], (Smith et al., 2024), superscript numbers) and figure/table/equation references exactly',
      'Keep chemical formulas, statistical notation (p < 0.05, n = 150), and units exactly',
      'Keep affiliations, DOI/ISSN, and section labels (Abstract, Keywords, Acknowledgments)',
    ],
  }],
  ['literature', '📚', 'Truyện / Văn học', GROUP.general, 'Truyện, tiểu thuyết, thơ', {
    translateHint: "Domain: literary work. Preserve the author's voice, tone and dialogue style; match the source register, not a formal one.",
    domain: 'LITERARY works', rulesTitle: 'LITERARY',
    images: 'images or illustrations', pageFurniture: false,
    rules: [
      'Preserve dialogue formatting, quotation marks, em dashes, ellipses, and other stylistic punctuation',
      'Preserve poetry/verse line breaks, stanza breaks, and indentation',
      'Keep chapter titles, epigraphs, dedications, and footnotes in their original formatting',
    ],
  }],
  ['technical', '🔧', 'Hướng dẫn Kỹ thuật', GROUP.industry, 'Tài liệu hướng dẫn, phần mềm, API', {
    translateHint: 'Domain: technical documentation. Use standard technical terminology; never translate code, commands, paths or identifiers.',
    domain: 'TECHNICAL documentation', rulesTitle: 'TECHNICAL',
    images: 'screenshots, diagrams, or UI elements',
    rules: [
      'Wrap code, CLI commands, file paths, and config values in `inline` code or ```code blocks```',
      'Keep identifiers, API endpoints, versions, keyboard shortcuts, and environment variables exactly',
      'Mark callouts with their printed label in bold (e.g., **Warning:**, **Note:**); do NOT add icons or emoji that are not on the page',
    ],
  }],
  ['finance', '💰', 'Tài chính / Kế toán', GROUP.business, 'Báo cáo tài chính, hoá đơn, sổ sách', {
    translateHint: 'Domain: finance/accounting. Use standard accounting terminology of the target language; keep account codes exact.',
    domain: 'FINANCIAL and ACCOUNTING documents', rulesTitle: 'FINANCE',
    images: 'charts, graphs, or logos',
    rules: [
      'Keep ALL numbers, currency symbols/codes, account codes, and tax IDs EXACTLY, including decimal and thousands separators as printed (do NOT convert 1.234,56 to 1,234.56)',
      'Preserve accounting table structure: debit/credit columns, subtotals, totals',
      'Keep audit opinion wording, auditor names, and certification stamps exactly',
    ],
  }],
  ['education', '🎓', 'Giáo dục / Đề thi', GROUP.general, 'Đề thi, bài tập, giáo trình', {
    translateHint: 'Domain: education/exams. Use standard academic terminology; keep question numbering, answer labels and points.',
    domain: 'EDUCATIONAL materials', rulesTitle: 'EDUCATION',
    images: 'images, diagrams, or illustrations',
    rules: [
      'Preserve question numbering, answer option labels (A. B. C. D.), and point values exactly',
      'Keep exam headers (school, exam code, time allowed) and instruction sections',
      'Keep blank answer spaces as ______ or [Answer space]',
    ],
  }],
  ['logistics', '🚢', 'Xuất nhập khẩu / Logistics', GROUP.business, 'Vận đơn, invoice, packing list, tờ khai', {
    translateHint: 'Domain: import-export/logistics. Use standard shipping and customs terminology; keep Incoterms and HS codes unchanged.',
    domain: 'IMPORT-EXPORT and LOGISTICS documents', rulesTitle: 'LOGISTICS',
    images: 'stamps, seals, barcodes, images, charts, or logos', imageNote: 'say which kind it is (e.g., [IMAGE: stamp — …])',
    rules: [
      'Keep ALL reference numbers (B/L, AWB, invoice, C/O), HS codes, container/seal numbers, Incoterms, and port codes EXACTLY',
      'Keep weights, volumes, quantities, amounts, and payment terms exactly',
      'Preserve table structure of invoices, packing lists, and customs declarations, and full party addresses',
    ],
  }],
  ['construction', '🏗️', 'Xây dựng / Kỹ thuật công trình', GROUP.industry, 'Bản vẽ, BOQ, thuyết minh kỹ thuật', {
    translateHint: 'Domain: construction/civil engineering. Use standard engineering terminology; keep material grades and standard codes exact.',
    domain: 'CONSTRUCTION and CIVIL ENGINEERING documents', rulesTitle: 'CONSTRUCTION',
    images: 'technical drawings, blueprints, or plans', imageNote: 'start the description with "drawing:"',
    rules: [
      'Keep ALL dimensions, elevations, grid references, rebar notations (Ø12@200), material grades, and standard codes EXACTLY',
      'Preserve drawing numbers/revisions and BOQ tables with item codes, units, and quantities',
      'Keep approval stamps, revision history, and sign-off blocks',
    ],
  }],
  ['marketing', '📢', 'Marketing / Quảng cáo', GROUP.business, 'Tờ rơi, catalogue, nội dung quảng cáo', {
    translateHint: 'Domain: marketing. Write persuasive, natural copy for the target audience; keep brand names and trademarks.',
    domain: 'MARKETING and ADVERTISING materials', rulesTitle: 'MARKETING',
    images: 'product images, logos, or visual elements',
    rules: [
      'Keep brand/product names and trademarks EXACTLY as stylized (™, ®), and slogans in their original casing',
      'Keep prices, promo codes, URLs, handles, and contact details exactly',
      'Preserve feature lists, comparison tables, testimonials with attribution, and callout boxes',
    ],
  }],
  ['news', '📰', 'Báo chí / Tin tức', GROUP.general, 'Bài báo, tin tức, tạp chí', {
    translateHint: 'Domain: news/journalism. Use concise journalistic style; keep quotes faithful, with attribution and datelines.',
    domain: 'NEWS and JOURNALISM articles', rulesTitle: 'NEWS',
    headings: 'Use Markdown headings: # for the headline, ## for subheadlines, ### for H3, etc.',
    images: 'photos', imageNote: 'write the printed caption and credit as normal text right after it',
    rules: [
      'Keep bylines, datelines, quotes with attribution, and sources exactly',
      'Keep sidebars, pull quotes, and info boxes clearly separated',
    ],
  }],
  ['pharmaceutical', '💊', 'Dược phẩm', GROUP.science, 'Tờ hướng dẫn thuốc, hồ sơ đăng ký, SDS', {
    translateHint: 'Domain: pharmaceutical. Use standard pharmacological and regulatory terminology; keep drug names and strengths exact.',
    domain: 'PHARMACEUTICAL documents', rulesTitle: 'PHARMACEUTICAL',
    images: 'chemical structures, images, charts, or logos', imageNote: 'for a chemical structure start with "chemical structure:"',
    rules: [
      'Keep drug names (generic and brand), chemical/IUPAC names, strengths, dosage forms, and routes EXACTLY',
      'Keep regulatory and batch numbers, dates, storage conditions, and pharmacokinetic/clinical data exactly',
      'Preserve labeled sections (contraindications, warnings, adverse reactions, excipients, SDS/GHS sections)',
    ],
  }],
  ['hr-resume', '💼', 'Nhân sự / CV / Hợp đồng LĐ', GROUP.business, 'CV, hồ sơ nhân sự, hợp đồng lao động', {
    translateHint: 'Domain: HR/employment. Use standard HR and labor-law terminology; keep job titles consistent.',
    domain: 'HUMAN RESOURCES documents', rulesTitle: 'HR',
    images: 'photos or logos',
    rules: [
      'Keep personal details, ID/insurance/tax numbers, dates, salaries, and scores EXACTLY',
      'Keep job titles, qualifications, certifications, and contact details as written',
      'Keep employment contract clauses with their exact numbering',
    ],
  }],
  ['manufacturing', '🏭', 'Sản xuất / Công nghiệp', GROUP.industry, 'Quy trình, BOM, SDS, thông số máy', {
    translateHint: 'Domain: manufacturing/industrial. Use standard engineering terminology; keep part numbers, tolerances and standards exact.',
    domain: 'MANUFACTURING and INDUSTRIAL documents', rulesTitle: 'MANUFACTURING',
    images: 'technical drawings, schematics, or P&ID', imageNote: 'start the description with "diagram:"',
    rules: [
      'Keep ALL part/model/serial numbers, standard references (ISO...), tolerances, and machine specifications EXACTLY',
      'Preserve BOM tables, SDS section structure (describe GHS pictograms as [GHS: symbol name]), and QC data',
      'Keep safety warnings and LOTO steps exactly',
    ],
  }],
  ['agriculture', '🌾', 'Nông nghiệp / Thực phẩm', GROUP.science, 'Nhãn thực phẩm, HACCP, kiểm dịch', {
    translateHint: 'Domain: agriculture/food safety. Use standard food-safety terminology; keep scientific names and E-codes exact.',
    domain: 'AGRICULTURE and FOOD SAFETY documents', rulesTitle: 'AGRICULTURE & FOOD',
    images: 'photos of crops, products, or labels',
    rules: [
      'Keep scientific names, active ingredients and concentrations, E/INS codes, and lab results EXACTLY',
      'Keep certification, batch, and traceability numbers, and nutrition labels exactly',
      'Preserve HACCP/GMP structure, allergen declarations, and storage/shelf-life instructions',
    ],
  }],
  ['electronics', '🔌', 'Điện / Điện tử', GROUP.industry, 'Datasheet, sơ đồ mạch, thông số linh kiện', {
    translateHint: 'Domain: electrical/electronics. Use standard electronics terminology; keep component values and signal names exact.',
    domain: 'ELECTRICAL and ELECTRONICS documents', rulesTitle: 'ELECTRONICS',
    images: 'circuit diagrams, schematics, PCB layouts, images, charts, or photos', imageNote: 'for a circuit start with "circuit:"',
    rules: [
      'Keep ALL component values, part numbers, ratings, frequencies, and reference designators EXACTLY',
      'Preserve pinout tables, truth tables, and test conditions exactly',
      'Keep compliance marks and signal/bus names as printed',
    ],
  }],
  ['tourism', '✈️', 'Du lịch / Khách sạn', GROUP.business, 'Lịch trình tour, đặt phòng, thực đơn', {
    translateHint: 'Domain: tourism/hospitality. Write warm, natural copy for travellers; keep place names and booking references.',
    domain: 'TOURISM and HOSPITALITY documents', rulesTitle: 'TOURISM',
    images: 'photos of destinations, rooms, or dishes',
    rules: [
      'Keep place names exactly as printed; do NOT add transliterations or translations that are not on the page',
      'Keep dates, times, prices, booking references, and flight/train details exactly',
      'Preserve itinerary structure (Day 1, Day 2...), menus with prices, and addresses in their local format',
    ],
  }],
  ['company-profile', '🏢', 'Hồ sơ năng lực / Giới thiệu công ty', GROUP.business, 'Hồ sơ năng lực, giới thiệu doanh nghiệp', {
    translateHint: 'Domain: company profile. Use polished corporate style; keep company and project names, certifications.',
    domain: 'COMPANY PROFILES and CORPORATE CAPABILITY STATEMENTS', rulesTitle: 'COMPANY PROFILE',
    images: 'company logos, project photos, org charts, or award images',
    rules: [
      'Keep company/brand names EXACTLY as stylized, and registration, tax, and license numbers exactly',
      'Keep key figures, project details (names, values, dates, clients), certifications, and contacts exactly',
      'Preserve org chart structure and vision/mission statements in their original wording',
    ],
  }],
];

module.exports = PRESETS.map(([id, icon, label, group, description, cfg]) => ({
  id,
  name: `${icon} ${label}`,
  prompt: cfg ? buildExtractPrompt(cfg) : '',
  translateHint: (cfg && cfg.translateHint) || '',
  builtin: true,
  icon,
  label,
  group,
  description,
}));

/**
 * markdown-export.js — dựng file .md tải về.
 *
 * File .md giữ markup Markdown chuẩn (#, **, |…|) và CHỈ markup chuẩn: không có
 * mũi tên "→" kiểu xem trước của app desktop, không có ký hiệu tự chế. File Word
 * thì ngược lại, không còn ký tự Markdown nào (xem stripStrayMarkdown ở lib).
 *
 *   clean      : chỉ bản dịch
 *   bilingual  : đoạn gốc rồi đoạn dịch, lần lượt từng đoạn
 *   two-column : bảng 2 cột | Bản gốc | Bản dịch | — dán vào Excel/Sheets/Notion vẫn ra 2 cột
 */

/** Ô bảng phải nằm trên một dòng: \n → <br>, | → \| để không tạo cột ma. */
function escapeCell(text) {
  return (text || '')
    .trim()
    .replace(/\\?\|/g, '\\|') // `\|` có sẵn không bị thoát hai lần
    .replace(/\r\n?/g, '\n')
    .replace(/\n{2,}/g, '<br><br>')
    .replace(/\n/g, '<br>');
}

function sectionsOf(unit) {
  if (!unit.sections_json) return null;
  try {
    const s = JSON.parse(unit.sections_json).filter(x => x && (x.original?.trim() || x.translation?.trim()));
    return s.length ? s : null;
  } catch {
    return null;
  }
}

function unitMarkdown(unit, mode, targetLabel) {
  const sections = mode === 'clean' ? null : sectionsOf(unit);
  if (!sections) return (unit.markdown || '').trim();

  if (mode === 'two-column') {
    return [
      `| Bản gốc | ${escapeCell(targetLabel)} |`,
      '| --- | --- |',
      ...sections.map(s => `| ${escapeCell(s.original)} | ${escapeCell(s.translation)} |`),
    ].join('\n');
  }
  return sections
    .map(s => [s.original?.trim(), s.translation?.trim()].filter(Boolean).join('\n\n'))
    .join('\n\n');
}

/**
 * @param {Array} units  dòng job_units theo thứ tự
 * @param {object} job   dòng jobs
 */
function buildMarkdown(units, job) {
  const label = job.kind === 'pdf' ? 'Trang' : 'Phần';
  // Tiêu đề cột bản dịch bằng tiếng Việt như cột "Bản gốc" (VD "Tiếng Anh" thay vì "English").
  const { LANGUAGES } = require('./ingest');
  const targetLabel = (LANGUAGES.find(l => l[0] === job.target_lang) || [])[1] || job.target_lang;
  const multi = units.length > 1;
  return units.map(u => {
    let body;
    if (u.status === 'done') body = unitMarkdown(u, job.mode, targetLabel);
    // Lỗi nhiều dòng thì gộp một dòng: dòng sau thoát khỏi khối trích dẫn sẽ trông như nội dung bản dịch.
    else if (u.status === 'failed') body = `> Lỗi khi dịch ${label.toLowerCase()} ${u.idx + 1}: ${String(u.error || '').replace(/\s*\r?\n\s*/g, ' ').trim()}`;
    else body = `> ${label} ${u.idx + 1} chưa được dịch.`;
    return multi ? `<!-- ${label} ${u.idx + 1} -->\n\n${body}` : body;
  }).join('\n\n---\n\n') + '\n';
}

module.exports = { buildMarkdown, escapeCell };

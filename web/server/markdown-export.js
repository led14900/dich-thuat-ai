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

const path = require('path');
// Bảng 2 cột dùng chung với app desktop (lib/markdown-two-column.js): cùng cách thoát ô và cùng cách tách
// khối mã / bảng con / công thức $$ ra khỏi bảng, hai nơi không lệch nhau nữa.
const twoCol = require(path.join(__dirname, '..', '..', 'lib', 'markdown-two-column.js'));
const { escapeCell } = twoCol;
const { outputLabels } = require(path.join(__dirname, '..', '..', 'lib', 'docx-generator.js'));

function sectionsOf(unit) {
  if (!unit.sections_json) return null;
  try {
    const s = JSON.parse(unit.sections_json).filter(x => x && (x.original?.trim() || x.translation?.trim()));
    return s.length ? s : null;
  } catch {
    return null;
  }
}

function unitMarkdown(unit, mode, targetLabel, labels) {
  const sections = mode === 'clean' ? null : sectionsOf(unit);
  if (!sections) return (unit.markdown || '').trim();

  if (mode === 'two-column') return twoCol.buildTable(sections, targetLabel, labels);
  return sections
    .map(s => [s.original?.trim(), s.translation?.trim()].filter(Boolean).join('\n\n'))
    .join('\n\n');
}

/**
 * @param {Array} units  dòng job_units theo thứ tự
 * @param {object} job   dòng jobs
 */
function buildMarkdown(units, job) {
  // Nhãn theo ngôn ngữ đích, chung bảng với file Word: đích tiếng Việt giữ nhãn Việt, đích khác dùng nhãn tiếng Anh.
  const labels = outputLabels(job.target_lang);
  const label = job.kind === 'pdf' ? labels.page : labels.part;
  // Tiêu đề cột bản dịch cùng ngôn ngữ với cột bản gốc.
  const { LANGUAGES } = require('./ingest');
  const targetLabel = labels.lang === 'vi' ? (LANGUAGES.find(l => l[0] === job.target_lang) || [])[1] || job.target_lang : job.target_lang;
  const multi = units.length > 1;
  return units.map(u => {
    let body;
    if (u.status === 'done') body = unitMarkdown(u, job.mode, targetLabel, labels);
    // Lỗi nhiều dòng thì gộp một dòng: dòng sau thoát khỏi khối trích dẫn sẽ trông như nội dung bản dịch.
    else if (u.status === 'failed') body = `> ${labels.failedUnit(label, u.idx + 1)}: ${String(u.error || '').replace(/\s*\r?\n\s*/g, ' ').trim()}`;
    else body = `> ${labels.pendingUnit(label, u.idx + 1)}`;
    return multi ? `<!-- ${label} ${u.idx + 1} -->\n\n${body}` : body;
  }).join('\n\n---\n\n') + '\n';
}

module.exports = { buildMarkdown, escapeCell };

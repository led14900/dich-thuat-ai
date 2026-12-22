/**
 * docx-generator.js
 * Convert OCR results (Markdown array from AI) into a Word document (.docx)
 * Uses the `docx` npm package
 */

const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  BorderStyle,
  WidthType,
  AlignmentType,
  ShadingType,
  Footer,
  PageNumber,
  SectionType,
  convertInchesToTwip,
} = require('docx');
const { parseMarkdown, withImageLabels } = require('./markdown-parser');
const { docxLayout } = require('./translate-output-mode');
const { buildTwoColumnTable, buildCopyHint, twoColumnFontSize } = require('./docx-two-column-layout');
const { runToDocx, displayMathParagraph, clearMathCache } = require('./docx-math');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Nhãn trong file Word. Tiếng Việt là mặc định (app desktop). Web truyền
 * settings.labelLanguage = ngôn ngữ đích: đích tiếng Việt giữ nhãn Việt, đích
 * khác dùng nhãn tiếng Anh trung lập (khách dịch Việt → Anh không còn thấy
 * "[Trang trắng]", "[Hình ảnh: …]" trong bản Word).
 */
const LABELS = {
  vi: {
    lang: 'vi', page: 'Trang', part: 'Phần', failedUnit: (u, n) => `Lỗi khi dịch ${u.toLowerCase()} ${n}`, pendingUnit: (u, n) => `${u} ${n} chưa được dịch.`,
    skipped: 'bị bỏ qua', error: 'lỗi', sourceUnit: (u, n) => `${u} gốc ${n}`,
    wordPage: 'Trang Word', image: 'Hình ảnh', noDescription: 'không có mô tả', blankPage: '[Trang trắng]',
    source: 'Bản gốc', target: 'Bản dịch', copyHint: 'Mẹo: rê chuột dọc theo một cột để bôi đen và copy riêng cột đó.',
  },
  en: {
    lang: 'en', page: 'Page', part: 'Part', failedUnit: (u, n) => `${u} ${n} could not be translated`, pendingUnit: (u, n) => `${u} ${n} has not been translated yet.`,
    skipped: 'skipped', error: 'error', sourceUnit: (u, n) => `Source ${u.toLowerCase()} ${n}`,
    wordPage: 'Word page', image: 'Image', noDescription: 'no description', blankPage: '[Blank page]',
    source: 'Source', target: 'Translation', copyHint: 'Tip: drag down one column to select and copy only that column.',
  },
};

// Chữ viết phải sang trái (Ả Rập, Do Thái…). Đoạn có chữ này nhiều hơn chữ Latin thì đặt chiều phải sang trái:
// thiếu cờ đó Word xếp ngược số, dấu câu và cột bảng.
const RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/g;
function isRtl(text) {
  const s = String(text || '');
  const rtl = (s.match(RTL_LETTER) || []).length;
  return rtl > 0 && rtl >= (s.match(/[A-Za-z\u00c0-\u024f]/g) || []).length;
}
const runsText = runs => (runs || []).map(r => (r.math || r.code ? '' : r.text || '')).join(' ');
/** Thuộc tính đoạn / run khi đoạn viết phải sang trái; đoạn thường thì không thêm gì vào file. */
const rtlPara = rtl => (rtl ? { bidirectional: true } : {});
const rtlRun = (rtl, r) => (rtl && !r.code && !/^[\s\x21-\x2f\x3a-\x40]*[A-Za-z]/.test(r.text || '') ? { rightToLeft: true } : {});

/** Bộ nhãn theo ngôn ngữ đích ("Vietnamese", "vi", "Tiếng Việt" hoặc trống → tiếng Việt). */
function outputLabels(lang) {
  const l = String(lang || '').trim().toLowerCase();
  return !l || l === 'vi' || l.startsWith('vietnam') || l.startsWith('tiếng việt') ? LABELS.vi : LABELS.en;
}

function reconstructBilingualSections(pageMarkdown) {
  if (!pageMarkdown) return [];
  // Tách khối theo dòng trống, kể cả xuống dòng Windows (\r\n) và dòng trống
  // chỉ chứa khoảng trắng: trước đây cả trang như vậy thành một khối duy nhất.
  const blocks = pageMarkdown.split(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/);
  const sections = [];
  let currentOriginal = '';
  let lastWasTranslation = false;

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    
    // Bản dịch được lưu bọc trong *...* (xem buildFullMarkdown ở renderer).
    // Đoạn gốc chỉ toàn chữ đậm `**Tiêu đề**` / `__Tiêu đề__` cũng mở và đóng
    // bằng dấu sao nhưng KHÔNG phải bản dịch; bản dịch in đậm thì bị bọc thành
    // `***…***` nên vẫn nhận ra được.
    const wrapped = (ch) => {
      if (!trimmed.startsWith(ch) || !trimmed.endsWith(ch) || trimmed.length < 2) return false;
      const dbl = ch + ch;
      const tpl = dbl + ch;
      return !(trimmed.startsWith(dbl) && trimmed.endsWith(dbl) && !(trimmed.startsWith(tpl) && trimmed.endsWith(tpl)));
    };
    // Đường kẻ ngang `***`, `___`, `* * *` mở và đóng bằng cùng ký tự nhưng
    // không phải bản dịch (cắt hai đầu thì còn sót `*` vào file Word).
    const isRule = /^([*_])(?:[ \t]*\1){2,}$/.test(trimmed);
    const isTranslation = !isRule && (wrapped('*') || wrapped('_'));
    
    if (isTranslation) {
      // Strip the wrapping asterisks
      const cleanedTranslation = trimmed.slice(1, -1).trim();
      // Bản dịch nhiều đoạn được bọc *...* TỪNG ĐOẠN (italicizeTranslation ở
      // renderer/js/history-format.js), nên các khối nghiêng liền nhau không
      // xen đoạn gốc nào là cùng một bản dịch. Trước đây đoạn thứ hai thành
      // một cặp riêng với cột gốc trống.
      const last = sections[sections.length - 1];
      if (!currentOriginal && lastWasTranslation && last) {
        last.translation += '\n\n' + cleanedTranslation;
        continue;
      }
      lastWasTranslation = true;
      sections.push({
        original: currentOriginal.trim(),
        translation: cleanedTranslation
      });
      currentOriginal = ''; // Reset for next section
    } else {
      lastWasTranslation = false;
      if (currentOriginal) {
        currentOriginal += '\n\n' + trimmed;
      } else {
        currentOriginal = trimmed;
      }
    }
  }
  
  // If there's any trailing original text without translation
  if (currentOriginal.trim()) {
    sections.push({
      original: currentOriginal.trim(),
      translation: ''
    });
  }
  
  return sections;
}
// Heading level mapping
const HEADING_MAP = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
};

/**
 * Lưới an toàn cuối cùng: file Word không được còn ký tự Markdown.
 *
 * parseMarkdown đã đổi các cặp **…**, *…*, `…` thành định dạng thật. Thứ còn
 * sót lại là dấu lẻ do model trả về hỏng (mở ** mà không đóng, "# " giữa
 * dòng sau khi bị nối...). Chỉ gỡ những dấu chắc chắn là Markdown: cặp ** / __,
 * dấu ` và # đầu dòng. Không đụng dấu * hay _ đơn lẻ vì chúng hay là nội dung
 * thật (chú thích *, tên biến file_name).
 */
function stripStrayMarkdown(text, { literal = false } = {}) {
  if (!text) return text;
  // Run có ký tự đã được người viết thoát (`\#`, `\``): dấu # / ` trong đó là
  // nội dung thật, không phải cú pháp sót lại — chỉ dọn cặp **/__.
  if (literal) {
    return text
      .split(/(_{3,})/)
      .map((part, i) => (i % 2 ? part : part.replace(/(?<![\p{L}\p{N}])(?:\*\*|__)(?=\S)|(?<=\S)(?:\*\*|__)(?![\p{L}\p{N}])/gu, '')))
      .join('');
  }
  // `**` / `__` kẹp giữa hai chữ (a__b, 2**3) là nội dung thật, không phải dấu
  // nhấn mạnh sót lại: giữ nguyên.
  // Ô trống điền đáp án `______` (từ 3 dấu `_`) là nội dung: chỉ dọn phần chữ hai bên.
  return text
    .split(/(_{3,})/)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<![\p{L}\p{N}])(?:\*\*|__)(?=\S)|(?<=\S)(?:\*\*|__)(?![\p{L}\p{N}])/gu, '')))
    .join('')
    .replace(/`+/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/, '');
}

class DocxGenerator {
  constructor(settings = {}) {
    this.font = settings.outputFont || 'Times New Roman';
    this.pageSize = settings.pageSize || 'A4';
    this.fontSize = (settings.outputFontSize || 12) * 2; // Half-points: 24 = 12pt
    this.settings = settings;
    this.labels = outputLabels(settings.labelLanguage);
    // "Trang" cho PDF/ảnh; tài liệu chữ (DOCX/TXT/văn bản dán) chia theo "Phần". Mặc định "Trang" (app desktop).
    this.unitLabel = settings.unitLabel || this.labels.page;
    // continuous: tài liệu chữ (không phải PDF/ảnh) — các phần nối liền, không ngắt trang
    // và không có chân trang "Phần gốc N" (phần là khối ~4000 ký tự, không phải trang thật).
    this.continuous = !!settings.continuous;
  }

  /**
   * Generate a .docx file from page OCR results
   *
   * @param {Array<{page, markdown, skipped, error}>} pageResults
   * @param {string} outputPath - file system path to write .docx
   * @returns {boolean} success
   */
  async generate(pageResults, outputPath) {
    const layout = docxLayout(this.settings);

    // MỖI TRANG GỐC = MỘT SECTION RIÊNG.
    //
    // Trước đây cả tài liệu là một section, các trang ngăn nhau bằng PageBreak.
    // Cách đó chỉ ngắt trang được, không cho phép mỗi trang có chân trang riêng,
    // nên người đọc không biết đoạn mình đang xem thuộc trang nào của bản gốc.
    //
    // Section thì mặc định bắt đầu ở trang mới, nên trang gốc 1 tràn 1,5 trang
    // Word thì trang gốc 2 tự nhảy sang trang Word thứ 3 — không bao giờ có hai
    // trang gốc chen nhau trên cùng một trang Word.
    //
    // Đã đo: 2500 trang -> ~2 MB, ~2,7 giây. Không đáng lo.
    // Dòng "Mẹo: rê chuột…" chỉ in một lần ở trang 2 cột đầu tiên, không lặp
    // lại trên từng trang của tài liệu hàng nghìn trang.
    this._copyHintShown = false;
    const sections = pageResults.map((res, idx) => {
      const children = withImageLabels(this.labels, () => this._buildPageChildren(res, layout));
      // Section rỗng hoặc kết thúc bằng bảng: Word báo file hỏng. Chế độ 2 cột đã
      // tự thêm paragraph; chế độ chỉ bản dịch thì trang có thể kết thúc bằng
      // bảng Markdown hoặc không có gì.
      if (children.length === 0 || children[children.length - 1] instanceof Table) {
        children.push(new Paragraph({ children: [] }));
      }
      return {
      properties: {
        ...(idx > 0 ? { type: this.continuous ? SectionType.CONTINUOUS : SectionType.NEXT_PAGE } : {}),
        page: {
          size: this._getPageSize(),
          margin: {
            top: convertInchesToTwip(1),
            right: convertInchesToTwip(1),
            bottom: convertInchesToTwip(1),
            left: convertInchesToTwip(1.25),
          },
        },
      },
      // Thiếu số trang thì dùng thứ tự, đừng in "Trang gốc undefined".
      // Liền mạch: chỉ section đầu có chân trang số trang Word (các section sau kế thừa).
      ...(this.continuous
        ? (idx === 0 ? { footers: { default: this._buildPageFooter(null) } } : {})
        : { footers: { default: this._buildPageFooter(res.page ?? (idx + 1)) } }),
      children,
    };
    });
    // Không có trang nào: Word không mở được tài liệu không có section.
    if (sections.length === 0) {
      sections.push({
        properties: { page: { size: this._getPageSize() } },
        children: [new Paragraph({ children: [] })],
      });
    }

    // Build document
    const doc = new Document({
      creator: this.settings.documentCreator || 'AI Translate',
      title: this.settings.documentTitle || 'Tài liệu AI Translate',
      description: this.settings.documentCreator || 'Converted with AI Translate',
      sections,
      styles: {
        default: {
          document: {
            run: {
              font: this.font,
              size: this.fontSize,
            },
          },
        },
      },
    });

    let buffer;
    try {
      buffer = await Packer.toBuffer(doc);
    } finally {
      // Công thức đã đổi của tài liệu này không cần giữ trong RAM sau khi đóng gói.
      clearMathCache();
    }
    // Ghi file tạm cùng thư mục rồi rename: xuất đè lên bản Word cũ mà hết ổ
    // đĩa hoặc bị ngắt giữa chừng thì không mất luôn cả bản cũ.
    const tmp = path.join(path.dirname(outputPath),
      `.${path.basename(outputPath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      await fs.promises.writeFile(tmp, buffer);
      await fs.promises.rename(tmp, outputPath);
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw err;
    }
    return true;
  }

  /**
   * Chân trang: số trang của BẢN GỐC, kèm số trang Word.
   *
   * Người đọc cần đối chiếu với file PDF gốc nên số trang gốc là số quan trọng;
   * số trang Word để ở sau cho việc in ấn và trích dẫn.
   */
  _buildPageFooter(pageNum) {
    // pageNum null: chỉ số trang Word (bố cục liền mạch).
    const head = pageNum == null ? [] : [
      new TextRun({
        text: this.labels.sourceUnit(this.unitLabel, pageNum),
        bold: true,
        font: this.font,
        size: 18,
        color: '555555',
      }),
    ];
    return new Footer({
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9', space: 6 } },
          children: [
            ...head,
            new TextRun({ text: `${pageNum == null ? '' : '   •   '}${this.labels.wordPage} `, font: this.font, size: 18, color: '999999' }),
            new TextRun({ children: [PageNumber.CURRENT], font: this.font, size: 18, color: '999999' }),
            new TextRun({ text: '/', font: this.font, size: 18, color: '999999' }),
            new TextRun({ children: [PageNumber.TOTAL_PAGES], font: this.font, size: 18, color: '999999' }),
          ],
        }),
      ],
    });
  }

  /** Toàn bộ nội dung của một trang gốc, theo bố cục đang chọn. */
  _buildPageChildren(result, layout) {
    const { page, markdown, skipped, error } = result;

    if (skipped) {
      return [new Paragraph({
        children: [new TextRun({ text: `[${this.unitLabel} ${page} — ${this.labels.skipped}]`, italics: true, color: '888888' })],
      })];
    }

    if (error) {
      return [new Paragraph({
        children: [new TextRun({ text: `[${this.unitLabel} ${page} — ${this.labels.error}: ${error}]`, italics: true, color: 'FF4444' })],
      })];
    }

    // Chế độ song ngữ cần cặp gốc–dịch. Bản ghi cũ (lịch sử, checkpoint từ bản
    // trước) không lưu bilingualSections nên phải dựng lại từ markdown.
    let sections = result.bilingualSections;
    if (!sections && layout !== 'clean' && markdown) {
      sections = reconstructBilingualSections(markdown);
    }

    // translateLanguage rỗng = chỉ trích xuất (bản desktop), khi đó markdown là
    // bản gốc và không được dựng lại thành cặp. Nhưng cặp có cấu trúc thật
    // (bilingualSections) thì luôn dùng được, kể cả khi nơi gọi quên truyền ngôn ngữ.
    const hasPairs = sections && sections.length > 0
      && Boolean(this.settings.translateLanguage || result.bilingualSections);

    if (layout === 'two-column' && hasPairs) {
      // Cột chỉ rộng ~8cm nên chữ trong bảng nhỏ hơn cỡ người dùng chọn. Phải
      // đổi cả this.fontSize vì _convertElements đặt cỡ chữ cho từng TextRun
      // theo trường đó — chỉ truyền fontSize vào buildTwoColumnTable thì mỗi
      // hàng tiêu đề nhỏ đi, còn nội dung vẫn giữ cỡ cũ.
      const cellFontSize = twoColumnFontSize(this.fontSize);
      const table = this._withFontSize(cellFontSize, () =>
        buildTwoColumnTable(sections, {
          renderMarkdown: md => this._convertElements(parseMarkdown(md), page),
          font: this.font,
          fontSize: cellFontSize,
          sourceLabel: this.labels.source,
          targetLabel: this.settings.targetLabel || this.settings.translateLanguage || this.labels.target,
          contentWidth: this._contentWidth(),
        })
      );
      if (table) {
        // Paragraph rỗng sau bảng: Word không cho bảng là phần tử cuối cùng của
        // một section, thiếu nó thì file mở ra báo lỗi cấu trúc.
        const hint = this._copyHintShown ? [] : [buildCopyHint(this.font, this.labels.copyHint)];
        this._copyHintShown = true;
        return [...hint, table, new Paragraph({ children: [] })];
      }
    }

    if (layout === 'interleaved' && hasPairs) {
      return this._buildInterleaved(sections, page);
    }

    return this._convertElements(parseMarkdown(markdown || ''), page);
  }

  /**
   * Chạy `fn` với một cỡ chữ khác, rồi trả cỡ cũ về.
   *
   * try/finally để một trang hỏng ném lỗi cũng không bỏ lại cỡ chữ nhỏ cho các
   * trang sau. An toàn vì mọi thứ trong `fn` đều chạy đồng bộ — docx dựng xong
   * cây phần tử ngay tại chỗ, không chờ await nào cả.
   */
  _withFontSize(size, fn) {
    const previous = this.fontSize;
    this.fontSize = size;
    try {
      return fn();
    } finally {
      this.fontSize = previous;
    }
  }

  /** Bố cục xen kẽ: đoạn gốc, rồi đoạn dịch in nghiêng màu xanh ngay dưới. */
  _buildInterleaved(sections, page) {
    const out = [];

    for (const sec of sections) {
      if (!sec.original?.trim() && !sec.translation?.trim()) continue;

      if (sec.original?.trim()) {
        const origDocEls = this._convertElements(parseMarkdown(sec.original), page);
        if (origDocEls.length === 0) {
          out.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
        } else {
          out.push(...origDocEls);
        }
      }

      if (sec.translation?.trim()) {
        out.push(...this._buildTranslationBlock(sec.translation, page));
      }

      out.push(new Paragraph({ children: [], spacing: { before: 60, after: 60 } }));
    }

    return out;
  }

  /** Khối bản dịch: in nghiêng, màu xanh, có vạch dọc bên trái. */
  _buildTranslationBlock(translation, page) {
    const out = [];
    const style = {
      spacing: { before: 40, after: 80 },
      border: { left: { style: BorderStyle.SINGLE, size: 4, color: '93C5FD', space: 6 } },
      indent: { left: 120 },
    };

    const elements = parseMarkdown(translation);

    for (const el of elements) {
      if (el.type === 'blank') continue;

      // Bảng, khối code, ảnh, gạch ngang: dựng đúng cấu trúc như phần gốc.
      // Trước đây các phần tử này không có `runs` nên rơi xuống nhánh dự
      // phòng và in NGUYÊN khối Markdown thô (dấu |, #, -) vào file Word.
      if (el.type !== 'paragraph' && el.type !== 'heading' && el.type !== 'listItem') {
        out.push(...this._convertElements([el], page));
        continue;
      }

      // Mục danh sách của bản dịch vẫn mang kiểu chữ bản dịch (nghiêng, xanh).
      const runs = el.type === 'listItem'
        ? [{ text: this._listPrefix(el) }, ...(el.runs || [])]
        : (el.runs || [{ text: el.text || '' }]);
      const rtl = isRtl(runsText(runs));
      out.push(new Paragraph({
        ...style,
        ...rtlPara(rtl),
        ...(el.type === 'listItem'
          ? { indent: { left: 120 + convertInchesToTwip(0.15 * ((el.indent || 0) + 1)) } }
          : {}),
        children: runs.map(run => runToDocx(run, r => new TextRun({
          // Mã nguồn giữ nguyên ký tự: `__init__` không được thành `init`.
          text: r.code ? r.text : stripStrayMarkdown(r.text, { literal: r.literal }),
          bold: r.bold || false,
          italics: true,
          strike: r.strike || undefined,
          font: r.code ? 'Courier New' : this.font,
          size: r.code ? 20 : this.fontSize,
          color: '2563EB',
          ...rtlRun(rtl, r),
        }), { size: this.fontSize, color: '2563EB' })),
        ...(el.type === 'heading' ? { heading: HEADING_MAP[el.level] || HeadingLevel.HEADING_3 } : {}),
      }));
    }

    // Không parse ra gì thì in thô, thà xấu còn hơn mất chữ.
    if (out.length === 0) {
      out.push(new Paragraph({
        ...style,
        children: [new TextRun({
          text: stripStrayMarkdown(translation),
          italics: true,
          color: '2563EB',
          font: this.font,
          size: this.fontSize,
        })],
      }));
    }

    return out;
  }

  /**
   * Convert parsed document elements to docx Paragraph/Table objects
   */
  _convertElements(elements, pageNum) {
    const result = [];

    for (const el of elements) {
      switch (el.type) {
        case 'heading':
          result.push(
            new Paragraph({
              heading: HEADING_MAP[el.level] || HeadingLevel.HEADING_1,
              ...rtlPara(isRtl(runsText(el.runs))),
              children: this._buildRuns(el.runs, { heading: true }),
            })
          );
          break;

        case 'paragraph':
          if (el.runs?.length > 0 && el.runs.some(r => r.text.trim())) {
            result.push(
              new Paragraph({
                ...rtlPara(isRtl(runsText(el.runs))),
                // Trích dẫn `> …`: thụt lề + vạch trái thay cho dấu `>`.
                ...(el.quote
                  ? {
                    indent: { left: convertInchesToTwip(0.3) },
                    border: { left: { style: BorderStyle.SINGLE, size: 6, color: 'BFBFBF', space: 6 } },
                  }
                  : {}),
                children: this._buildRuns(el.runs),
              })
            );
          }
          break;

        case 'math':
          result.push(displayMathParagraph(el.latex, { size: this.fontSize }));
          break;

        case 'blank':
          result.push(new Paragraph({ children: [] }));
          break;

        case 'hr':
          result.push(
            new Paragraph({
              border: { bottom: { color: 'AAAAAA', space: 1, style: BorderStyle.SINGLE, size: 6 } },
              children: [],
            })
          );
          break;

        case 'code':
          result.push(
            new Paragraph({
              // Mỗi dòng code một TextRun ngắt dòng: Word coi ký tự '\n' trong
              // <w:t> là dấu cách, cả khối code dồn thành một dòng.
              children: (el.text || '').split(/\r?\n/).map((codeLine, idx) =>
                new TextRun({
                  text: codeLine,
                  break: idx > 0 ? 1 : undefined,
                  font: 'Courier New',
                  size: 20, // 10pt
                  color: '444444',
                })
              ),
              shading: { type: ShadingType.SOLID, color: 'F4F4F4' },
            })
          );
          break;

        case 'listItem': {
          const indentInches = 0.15 * ((el.indent || 0) + 1);
          const prefix = this._listPrefix(el);
          
          // Số thứ tự/dấu chấm là run riêng: ghép vào run đầu thì run đầu mà là
          // công thức sẽ biến "1. " thành một phần của LaTeX.
          const runsCopy = [{ text: prefix }, ...(el.runs || [])];

          result.push(
            new Paragraph({
              indent: { left: convertInchesToTwip(indentInches) },
              ...rtlPara(isRtl(runsText(runsCopy))),
              children: this._buildRuns(runsCopy),
            })
          );
          break;
        }

        case 'table': {
          const table = this._buildTable(el.rows, el.aligns);
          if (table) result.push(table);
          break;
        }

        case 'image':
          result.push(
            new Paragraph({
              children: [
                // Mô tả ảnh cũng không được lọt dấu Markdown, và theo cỡ chữ
                // đang dùng (nhỏ hơn trong bảng 2 cột).
                new TextRun({
                  text: `[${this.labels.image}: ${stripStrayMarkdown(el.alt || '') || this.labels.noDescription}]`,
                  italics: true,
                  color: '666666',
                  font: this.font,
                  size: this.fontSize,
                }),
              ],
            })
          );
          break;
      }
    }

    return result;
  }

  /** Số thứ tự hoặc dấu chấm đầu dòng, giữ đúng nhãn gốc ("0.", "01."). */
  _listPrefix(el) {
    if (!el.ordered) return '• ';
    const label = el.numberText ?? (Number.isFinite(el.number) ? String(el.number) : '1');
    return `${label}. `;
  }

  /** Bề rộng vùng in (twip) = khổ giấy trừ lề trái 1,25" và lề phải 1". */
  _contentWidth() {
    return this._getPageSize().width - convertInchesToTwip(1.25) - convertInchesToTwip(1);
  }

  /**
   * Convert Run[] to TextRun[]
   */
  _buildRuns(runs = [], { heading = false } = {}) {
    if (!runs || runs.length === 0) {
      return [new TextRun({ text: '' })];
    }
    const rtl = isRtl(runsText(runs));
    return runs.map(run => runToDocx(run, r =>
      new TextRun({
        text: r.code ? r.text : stripStrayMarkdown(r.text, { literal: r.literal }),
        // Tiêu đề: để style Heading quyết định cỡ chữ và in đậm, không ép về cỡ chữ thường.
        bold: heading || r.bold || false,
        italics: r.italic || false,
        strike: r.strike || undefined,
        font: r.code ? 'Courier New' : this.font,
        size: r.code ? 20 : heading ? undefined : this.fontSize,
        color: r.code ? '444444' : undefined,
        ...rtlRun(rtl, r),
      }), { size: this.fontSize }));
  }

  /**
   * Build a Table element from row data
   */
  _buildTable(rows, aligns) {
    // Bảng/hàng không có ô là OOXML không hợp lệ. Hàng thiếu cột (AI hay sinh)
    // được đệm ô trống cho đủ, để khung bảng không bị vỡ trong Word.
    const validRows = (rows || []).filter(r => Array.isArray(r) && r.length > 0);
    if (validRows.length === 0) return null;
    const maxCols = Math.max(...validRows.map(r => r.length));
    const padded = validRows.map(r => (r.length < maxCols
      ? [...r, ...Array.from({ length: maxCols - r.length }, () => ({ text: '' }))]
      : r));
    const cellText = cell => (cell.runs?.length ? runsText(cell.runs) : cell.text || '');
    const tableRtl = isRtl(padded.flat().map(cellText).join(' '));
    const tableRows = padded.map((row, rowIdx) =>
      new TableRow({
        // Hàng đầu là tiêu đề: bảng dài qua trang thì tự in lại ở đầu trang mới.
        tableHeader: rowIdx === 0,
        children: row.map((cell, col) =>
          new TableCell({
            children: [
              new Paragraph({
                ...rtlPara(isRtl(cellText(cell)) || (tableRtl && !/\p{L}/u.test(cellText(cell)))),
                ...(aligns?.[col] && !tableRtl ? { alignment: aligns[col] === 'center' ? AlignmentType.CENTER : AlignmentType.RIGHT } : {}),
                // Ô bảng cũng phải in được chữ đậm/nghiêng. Trước đây lấy thẳng
                // cell.text nên `**Tổng cộng**` hiện nguyên dấu sao trong Word.
                children: (cell.runs?.length ? cell.runs : [{ text: cell.text || '' }]).map(run => runToDocx(run, r =>
                  new TextRun({
                    text: r.code ? r.text : stripStrayMarkdown(r.text, { literal: r.literal }),
                    bold: r.bold || cell.bold || rowIdx === 0, // hàng đầu là tiêu đề
                    italics: r.italic || false,
                    strike: r.strike || undefined,
                    font: r.code ? 'Courier New' : this.font,
                    size: r.code ? 20 : this.fontSize,
                    ...rtlRun(isRtl(cellText(cell)), r),
                  }), { size: this.fontSize })
                ),
              }),
            ],
            margins: { top: 40, bottom: 40, left: 80, right: 80 },
            shading: rowIdx === 0
              ? { type: ShadingType.SOLID, color: 'E8E8E8' }
              : undefined,
          })
        ),
      })
    );

    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: tableRows,
      ...(tableRtl ? { visuallyRightToLeft: true } : {}),
      borders: {
        top: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
        bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
        left: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
        right: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
        insideH: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
        insideV: { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' },
      },
    });
  }

  /**
   * Map page size string to docx page dimensions
   */
  _getPageSize() {
    const sizes = {
      'A4': { width: convertInchesToTwip(8.27), height: convertInchesToTwip(11.69) },
      'A3': { width: convertInchesToTwip(11.69), height: convertInchesToTwip(16.54) },
      'Letter': { width: convertInchesToTwip(8.5), height: convertInchesToTwip(11) },
      'Legal': { width: convertInchesToTwip(8.5), height: convertInchesToTwip(14) },
    };
    return sizes[this.pageSize] || sizes['A4'];
  }
}

module.exports = DocxGenerator;
module.exports.outputLabels = outputLabels;
module.exports.stripStrayMarkdown = stripStrayMarkdown;
module.exports.reconstructBilingualSections = reconstructBilingualSections;

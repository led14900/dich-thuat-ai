/**
 * translate-controller.js
 * Orchestrates the entire application state for the conversion process.
 * 
 * Pipeline Flow:
 * 1. User selects PDF -> loaded via PDF.js.
 * 2. `startConvert`: Initializes UI and starts loop over `selectedPages`.
 * 3. `processPageCore`: 
 *      - Extracts image from PDF.js.
 *      - Sends to Main Process for OCR.
 *      - (Optional) Sends OCR text to Main Process for Translation.
 * 4. Stores results in `currentPageResults`.
 * 5. Calls `window.api.docx.generate` to build the final Word file.
 */
window.TranslateController = (() => {
  let abortController = null;
  let isPaused = false;
  let startTime = null;
  let lastOutputPath = null;
  let lastFullMarkdown = null;
  // So trang goc khop tung khoi trong lastFullMarkdown (xem collectPageNumbers).
  let lastPageNumbers = [];
  let lastInputPath = null;
  let currentHistoryId = null;
  let currentRunId = null;
  const activeRequestIds = new Set();

  // Mỗi lần startConvert có một số thứ tự riêng. "Chạy tiếp" dùng lại runId cũ,
  // nên runId không đủ để phân biệt hai lần chạy: lần cũ đang gỡ dần (sau Huỷ)
  // không được đụng vào listener, bộ đếm hay màn hình của lần mới.
  let runSeq = 0;
  // Đang trong một lần dịch (từ lúc bấm bắt đầu tới khi tổng kết xong). Dùng để
  // chặn mở tài liệu khác / bấm bắt đầu lần nữa giữa chừng.
  let runActive = false;
  // Lần chạy chính chưa ghi Lịch sử: token của "Thử lại" lúc này sẽ nằm trong
  // tổng của lần chạy, không ghi thống kê riêng (tránh cộng hai lần).
  let runAccountingPending = false;
  // Kết quả "Thử lại" hoàn tất TRONG lúc vòng chạy chính chưa xong. Không giữ
  // riêng thì Promise.all của vòng chính trả về kết quả lỗi ban đầu và đè mất.
  const retryOverrides = new Map();
  // Cấu hình, tài liệu và tổng số trang của lần chạy — để Huỷ, Lưu Word, Xuất
  // Markdown, Thử lại dùng đúng dữ liệu của lần dịch chứ không phải cài đặt /
  // tài liệu đang mở lúc bấm nút.
  let runSettings = null;
  let runFilePath = null;
  let runTotalPages = 0;
  let runSelectedPages = null;
  // Promise hoàn tất khi vòng xử lý của lần chạy hiện tại kết thúc hẳn.
  let runLoopDone = Promise.resolve();
  // Trang dịch xong của lần chạy hiện tại, giữ trong bộ nhớ ngay khi xong —
  // độc lập với checkpoint trên đĩa. Ghi checkpoint lỗi (đĩa đầy, bị khoá) thì
  // lúc Huỷ vẫn còn trang này để tổng kết, không mất trang đã trả tiền.
  const runDoneResults = new Map();
  // Đã bấm Huỷ nhưng chưa tổng kết xong (chờ vòng chạy dừng, ghi Lịch sử).
  // Trong lúc này không cho bắt đầu lần mới, nếu không phần tổng kết đọc nhầm
  // biến của lần mới hoặc bị bỏ qua, mất Lịch sử/Thống kê của lần đã huỷ.
  let cancelFinalizing = false;
  // Listener usage:stats của vòng chạy chính. Giữ tham chiếu để gỡ đúng nó
  // (off), không gỡ nhầm listener của "Thử lại" đang chạy.
  let runUsageListener = null;
  // Đồng hồ "Đã dùng" chạy mỗi giây, không chỉ nhích khi một trang xong.
  let elapsedTimer = null;

  let activePreviewPageNum = null;
  const pageOutputs = {};

  // Track page results for retry updates + page timing for ETA
  let currentPageResults = [];
  // Dem trang dich xong. Khong the dem lai tu the DOM: tu ban 1.2.9 the cu bi
  // thu hoi de giu DOM nho, nen dem the se thieu o tai lieu hang nghin trang.
  let successPageCount = 0;
  // Trang da xong tu lan chay truoc (Chay tiep). Thong ke chi duoc cong phan
  // moi, khong thi mot tai lieu 10 trang huy o trang 4 roi chay tiep se thanh
  // 14 trang tren Dashboard.
  let resumedPageCount = 0;
  // Chỉ cần số trang đã đo và tổng thời gian để tính trung bình cho ETA; giữ
  // cả mảng mẫu của 2500 trang là tốn bộ nhớ vô ích.
  let pageTimeCount = 0;
  let pageTimeTotalMs = 0;          // tổng chạy sẵn, tránh reduce() O(n²)
  let concurrentPagesForETA = 1;    // ETA phải biết có bao nhiêu trang chạy song song
  // Thời gian chờ lượt gọi API cũng là thời gian thật: ETA phải tính cả nó.
  let requestDelayForETA = 0;       // ms giữa hai yêu cầu API
  let requestsPerPageForETA = 1;    // OCR (+ dịch)
  let loopStartedAt = 0;            // lúc vòng xử lý của phiên này bắt đầu

  // Track accumulated token usage and cost
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUSD = 0;

  function updateUsageDisplay() {
    const el = document.getElementById('usage-stats');
    if (!el) return;
    const totalTokens = totalInputTokens + totalOutputTokens;
    if (totalTokens === 0) {
      el.textContent = '';
      return;
    }
    const costStr = `$${totalCostUSD.toFixed(4)}`;
    el.innerHTML = `<strong>${totalTokens.toLocaleString()}</strong> tokens &#183; <span style="color:var(--accent)">${costStr}</span>`;
  }

  // ── Run checkpoints ─────────────────────────────────────────────
  //
  // Nothing used to reach disk until all pages had resolved, so cancelling at
  // page 2400 of 2500 discarded every page already paid for. Each finished page
  // is now written out immediately.

  /**
   * Persist one finished page. Deliberately swallows errors: a checkpoint is a
   * safety net, and failing to write one must never kill a working run.
   */
  async function saveCheckpoint(result, runId = currentRunId) {
    if (!runId || !window.api?.checkpoint) return;
    try {
      await window.api.checkpoint.append(runId, {
        page: result.page,
        markdown: result.markdown || '',
        bilingualSections: result.bilingualSections || null,
        skipped: !!result.skipped,
        error: result.error || null,
        // Trang lỗi ở bước dịch: giữ văn bản OCR để chạy tiếp/thử lại chỉ dịch.
        ...(result.error && typeof result.ocrMarkdown === 'string' && result.ocrMarkdown
          ? { ocrMarkdown: result.ocrMarkdown, ocrKey: result.ocrKey || null }
          : {}),
        savedAt: Date.now(),
      });
    } catch (err) {
      console.warn('[checkpoint] không lưu được trang', result.page, err.message);
    }
  }

  /** Recover pages already finished for a run — used after a cancel or crash. */
  async function loadCheckpoint(runId) {
    if (!runId || !window.api?.checkpoint) return [];
    try {
      return await window.api.checkpoint.read(runId);
    } catch (err) {
      console.warn('[checkpoint] không đọc được:', err.message);
      return [];
    }
  }

  /**
   * If this document has an unfinished run, ask whether to continue it.
   * @returns {Promise<{runId: string, donePages: Set<number>, doneResults: Array}|null>}
   */
  /**
   * @returns {Promise<{runId, donePages, doneResults}|null|'cancel'>}
   *   'cancel' = người dùng đóng hộp thoại: không xoá gì, không gọi API.
   */
  async function offerResume(filePath, selectedPages, settings = {}) {
    if (!filePath || !window.api?.checkpoint?.findForFile) return null;

    let found;
    try {
      found = await window.api.checkpoint.findForFile(filePath);
    } catch {
      return null;
    }
    if (!found?.runId) return null;

    // Chỉ ghép được với lần dịch cùng ngôn ngữ đích và cùng chế độ. Đổi từ
    // tiếng Việt sang tiếng Anh, hay từ "chỉ bản dịch" sang "2 cột", rồi chạy
    // tiếp sẽ ra một tài liệu nửa nọ nửa kia. Không khớp thì dịch mới, nhưng
    // KHÔNG xoá checkpoint cũ (người dùng có thể quay lại cấu hình đó).
    const meta = found.meta || {};
    if (Object.prototype.hasOwnProperty.call(meta, 'targetLang')
        && (meta.targetLang ?? '') !== (settings.translateLanguage ?? '')) {
      return null;
    }
    if (meta.translateMode
        && meta.translateMode !== resolveTranslateMode(settings)) {
      return null;
    }
    // Ngôn ngữ nguồn khác (ví dụ lần trước ép "tiếng Nhật", lần này "tự nhận")
    // cũng cho bản OCR/dịch khác: không ghép hai lần với nhau.
    if (meta.sourceLang
        && meta.sourceLang !== (settings.sourceLanguage || 'auto')) {
      return null;
    }

    const saved = await loadCheckpoint(found.runId);
    // Only successful pages count — a page that failed still needs doing.
    const done = saved.filter(r => !r.error && !r.skipped && (r.markdown || hasBilingualSections(r)));
    const wanted = new Set(selectedPages);
    const usable = done.filter(r => wanted.has(r.page));
    // Trang lỗi ở bước dịch nhưng OCR đã xong (và cùng prompt trích xuất):
    // chạy tiếp chỉ gọi lại bước dịch.
    const ocrByPage = new Map();
    for (const r of saved) {
      if (!wanted.has(r.page) || usable.some(u => u.page === r.page)) continue;
      const ocr = reusableOcrOf(r, settings);
      if (ocr) ocrByPage.set(r.page, ocr);
    }

    // Không có trang nào dùng lại được cho LẦN CHỌN TRANG NÀY (hoặc đọc lỗi):
    // dịch mới, nhưng không tự xoá checkpoint — nó vẫn có thể có những trang
    // đã trả tiền mà người dùng chỉ đang không chọn lần này.
    if (usable.length === 0 && ocrByPage.size === 0) {
      return null;
    }

    const remaining = selectedPages.length - usable.length;
    const when = found.savedAt ? new Date(found.savedAt).toLocaleString('vi-VN') : 'lần trước';
    const ok = await window.api.dialog.confirm({
      title: 'Chạy tiếp lần dịch dang dở?',
      type: 'question',
      message:
        `Tài liệu này có một lần dịch chưa hoàn tất (${when}).\n\n` +
        `Đã dịch xong: ${usable.length} trang\n` +
        `Còn lại: ${remaining} trang\n` +
        (ocrByPage.size > 0
          ? `(trong đó ${ocrByPage.size} trang đã trích xuất xong, chỉ cần dịch lại)\n\n`
          : '\n') +
        (remaining > 0
          ? `Chọn "Chạy tiếp" để chỉ dịch ${remaining} trang còn lại.\n`
          : 'Mọi trang đã chọn đều đã dịch xong — "Chạy tiếp" sẽ dùng lại kết quả cũ, không gọi API.\n') +
        `Chọn "Dịch lại từ đầu" sẽ bỏ kết quả cũ và gọi lại API cho cả ${selectedPages.length} trang.`,
      buttons: ['Chạy tiếp', 'Dịch lại từ đầu', 'Huỷ'],
    });

    // Ba nút: dialog:confirm trả chỉ số nút (0, 1, 2). Đóng hộp thoại = 2 =
    // Huỷ — trước đây bị hiểu là "Dịch lại từ đầu": xoá checkpoint rồi gọi API
    // cho cả tài liệu.
    if (ok === 1) {
      await clearCheckpoint(found.runId);
      return null;
    }
    if (ok !== 0 && ok !== true) {
      return 'cancel';
    }

    return {
      runId: found.runId,
      donePages: new Set(usable.map(r => r.page)),
      doneResults: usable,
      ocrByPage,
    };
  }

  async function clearCheckpoint(runId) {
    if (!runId || !window.api?.checkpoint) return;
    try {
      await window.api.checkpoint.clear(runId);
    } catch { /* leaving a stale checkpoint behind is harmless; pruned after 7 days */ }
  }

  /**
   * Ghi vào Lịch sử những lần dịch bị đứt vì app tắt giữa chừng.
   *
   * Huỷ bằng nút Huỷ thì ghi ngay tại chỗ, nhưng app bị tắt (đóng cửa sổ, mất
   * điện, treo máy) thì không có cơ hội đó — phần đã dịch chỉ nằm trong
   * checkpoint và người dùng không thấy ở đâu cả. Chạy lúc mở app: mỗi
   * checkpoint chưa ghi sẽ thành một mục "chưa hoàn tất".
   *
   * Checkpoint vẫn giữ nguyên để "Chạy tiếp" dùng tiếp, và được đánh dấu để
   * lần mở sau không ghi trùng.
   */
  /**
   * @returns {Promise<{failed: number}>} số lần dịch không ghi được vào Lịch
   *   sử — nơi gọi không được dọn checkpoint nếu còn lần nào hỏng.
   */
  async function recoverUnfinishedRuns() {
    if (!window.api?.checkpoint?.list) return { failed: 0 };

    let runs = [];
    try {
      runs = await window.api.checkpoint.list();
    } catch {
      return { failed: 1 };
    }
    let failed = 0;

    for (const run of runs) {
      const meta = run.meta;
      if (!meta || meta.historySavedAt) continue;

      try {
        // Đọc thẳng, KHÔNG qua loadCheckpoint (nuốt lỗi thành []): đọc hỏng mà
        // coi như rỗng thì lần này không tính là thất bại, app.js vẫn dọn
        // checkpoint cũ và phần đã dịch mất luôn.
        let pages = await window.api.checkpoint.read(run.runId);
        if (!Array.isArray(pages)) pages = [];
        // "Chạy tiếp" dùng lại runId, nên checkpoint có thể còn trang của lần
        // chọn trước. Chỉ ghi vào Lịch sử những trang thuộc lần chạy bị đứt.
        if (Array.isArray(meta.selectedPages)) {
          const sel = new Set(meta.selectedPages);
          pages = pages.filter(p => sel.has(p.page));
        }
        pages.sort((a, b) => a.page - b.page);
        // Token/chi phí của phiên bị đứt được ghi dần vào meta sau mỗi trang
        // (saveRunUsage); trước đây ghi cứng 0 như thể không tốn gì.
        const usage = meta.usage || {};

        const markdown = pages.length ? buildFullMarkdown(pages) : '';
        if (!markdown) {
          // Chưa trang nào xong nhưng API đã bị gọi (OCR xong, dịch lỗi rồi app
          // tắt): không đáng một mục Lịch sử, nhưng chi phí vẫn phải vào Thống kê.
          if ((usage.totalTokens || 0) > 0 && window.api.stats?.add) {
            await window.api.stats.add({
              inputFile: meta.filePath || '',
              runId: run.runId,
              status: 'interrupted',
              pageCount: meta.totalPages || 0,
              pagesProcessed: 0,
              sourceLang: meta.sourceLang || 'auto',
              targetLang: meta.targetLang || '',
              model: meta.model || '',
              totalTokens: usage.totalTokens || 0,
              costUSD: usage.costUSD || 0,
              success: false,
            });
            await window.api.checkpoint.saveMeta(run.runId, { historySavedAt: Date.now() });
          }
          continue;
        }

        const done = pages.filter(p => !p.error && !p.skipped).length;

        await window.api.history.add({
          inputFile: meta.filePath || '',
          inputType: (meta.filePath || '').split('.').pop().toLowerCase() || 'pdf',
          pageCount: meta.totalPages || pages.length,
          pagesProcessed: done,
          // Thống kê chỉ nhận phần dịch trong phiên bị đứt, không cộng lại các
          // trang của phiên trước (Chạy tiếp).
          pagesDelta: Math.max(0, done - (meta.resumedPageCount || 0)),
          sourceLang: meta.sourceLang || 'auto',
          targetLang: meta.targetLang || '',
          translateMode: meta.translateMode || 'bilingual',
          model: meta.model || '',
          totalTokens: usage.totalTokens || 0,
          costUSD: usage.costUSD || 0,
          elapsedMs: usage.elapsedMs || 0,
          outputPath: '',
          success: false,
          status: 'interrupted',
          runId: run.runId,
          // Lưu danh sách trang có cấu trúc (xem history-format.js), không lưu
          // chuỗi Markdown đã ghép: xuất Word từ Lịch sử giữ được cặp gốc–dịch.
          markdownContent: HistoryFormat.encode(pages),
          pageNumbers: collectPageNumbers(pages)
        });

        await window.api.checkpoint.saveMeta(run.runId, { historySavedAt: Date.now() });
      } catch (err) {
        failed++;
        console.error('Không khôi phục được lần dịch dang dở:', err);
      }
    }
    return { failed };
  }

  /**
   * Ghi token/chi phí/thời gian của phiên đang chạy vào meta checkpoint, để
   * nếu app bị tắt giữa chừng thì lần mở sau vẫn ghi đúng chi phí vào Lịch sử.
   */
  function saveRunUsage(runId) {
    if (!runId || !window.api?.checkpoint?.saveMeta) return;
    window.api.checkpoint.saveMeta(runId, {
      usage: {
        totalTokens: totalInputTokens + totalOutputTokens,
        costUSD: totalCostUSD,
        elapsedMs: startTime ? Date.now() - startTime : 0,
      },
    }).catch(() => { /* chỉ là phao cứu sinh, không làm hỏng lần chạy */ });
  }

  // ── Progress cards ──────────────────────────────────────────────
  //
  // Each card is ~8 DOM nodes and used to carry 3 event listeners of its own,
  // all created up front. At 100 pages that is fine; at 2500 it is ~20k nodes
  // and ~7.5k listeners built in one go, which freezes the window on startup.
  //
  // So: render everything up front only for documents small enough to scroll
  // through, and above that create cards on demand, keeping a bounded number
  // alive. Clicks are handled by one delegated listener either way.

  // Render all cards up front at or below this many pages.
  const CARD_EAGER_LIMIT = 300;
  // Cards kept in the DOM when running lazily. Errors are never dropped.
  const CARD_KEEP_ALIVE = 150;

  let cardsAreLazy = false;
  let cardSettings = null;
  let progressDelegationBound = false;

  function pageCardHTML(pageNum) {
    return `
        <div class="page-progress-card status-waiting" id="page-card-${pageNum}" data-page="${pageNum}" style="cursor: pointer;">
          <div class="page-card-header">
            <div class="page-card-title">
              <span>Trang ${pageNum}</span>
            </div>
            <div class="page-card-status-text" id="page-status-${pageNum}">
              ⏳ Đang chờ...
            </div>
          </div>
          <div class="page-card-micro-progress" style="height: 3px; background: var(--border); margin-top: 8px; border-radius: 2px; overflow: hidden; display: none;" id="page-progress-bar-container-${pageNum}">
            <div id="page-progress-bar-${pageNum}" style="height: 100%; width: 100%; background: var(--accent); transition: width 0.3s ease; animation: pulse-opacity 1.5s infinite;"></div>
          </div>
          <button class="page-card-preview-btn" id="page-btn-preview-${pageNum}" style="display:none; text-align: left; width: fit-content; margin-top: 8px;">📄 Xem văn bản</button>
          <button class="btn btn-secondary btn-sm" id="page-btn-retry-${pageNum}" style="display:none; width: fit-content; margin-top: 4px;">🔄 Thử lại</button>
          <div class="page-card-preview-area" id="page-preview-${pageNum}"></div>
        </div>
      `;
  }

  function setupPageProgress(selectedPages, settings) {
    const container = document.getElementById('page-progress-container');
    if (!container) return;

    cardSettings = settings;
    cardsAreLazy = selectedPages.length > CARD_EAGER_LIMIT;

    container.innerHTML = cardsAreLazy
      ? `<div class="page-progress-note" id="page-progress-note" style="padding:8px 0;opacity:.75;font-size:13px;">
           Chỉ hiển thị các trang gần đây nhất.
         </div>`
      : selectedPages.map(pageCardHTML).join('');

    // One delegated listener for the whole list, instead of three per card.
    if (!progressDelegationBound) {
      progressDelegationBound = true;
      container.addEventListener('click', (e) => {
        const card = e.target.closest?.('.page-progress-card');
        if (!card) return;
        const pageNum = Number(card.dataset.page);
        if (!Number.isFinite(pageNum)) return;

        if (e.target.closest('.page-card-preview-btn')) {
          e.stopPropagation();
          togglePagePreview(pageNum);
          return;
        }
        if (e.target.closest('#page-btn-retry-' + pageNum)) {
          e.stopPropagation();
          retryPage(pageNum, cardSettings);
          return;
        }
        if (e.target.classList.contains('page-card-preview-area')) return;
        selectPageCard(pageNum);
      });
    }
  }

  /** Create this page's card if lazy mode dropped or never made it. */
  function ensurePageCard(pageNum) {
    if (document.getElementById(`page-card-${pageNum}`)) return;
    const container = document.getElementById('page-progress-container');
    if (!container) return;

    container.insertAdjacentHTML('beforeend', pageCardHTML(pageNum));
    if (!cardsAreLazy) return;

    // Retire the oldest finished cards. Errors stay so "Thử lại" remains reachable.
    const cards = container.querySelectorAll('.page-progress-card');
    let excess = cards.length - CARD_KEEP_ALIVE;
    for (const card of cards) {
      if (excess <= 0) break;
      if (card.classList.contains('status-success')) {
        card.remove();
        excess--;
      }
    }
  }

  function selectPageCard(pageNum) {
    document.querySelectorAll('.page-progress-card').forEach(c => c.classList.remove('active'));
    const card = document.getElementById(`page-card-${pageNum}`);
    if (card) card.classList.add('active');
    
    activePreviewPageNum = pageNum;
    renderFullOutput();
  }

  /**
   * Render the live preview panel.
   *
   * This used to concatenate EVERY page into one string and assign it to
   * textContent — on every streaming chunk. That is O(total document) per
   * chunk, so cost grows with the square of the document size: fine at 100
   * pages (~0.3 MB rebuilt per frame), a hard UI freeze at 2500 (~7.5 MB).
   *
   * The panel is a live progress view, not the deliverable — the complete
   * translation goes to the output file. So only the most recent pages are
   * shown, which keeps every rebuild bounded no matter how long the document is.
   */
  const PREVIEW_PAGE_WINDOW = 50;

  let _renderPending = false;
  function renderFullOutput() {
    if (_renderPending) return;
    _renderPending = true;
    requestAnimationFrame(() => {
      _renderPending = false;
      const el = document.getElementById('translate-output');
      if (!el) return;

      const sortedPages = Object.keys(pageOutputs).map(Number).sort((a, b) => a - b);
      const window_ = new Set(sortedPages.slice(-PREVIEW_PAGE_WINDOW));
      // Retrying an early page while the run is far ahead would otherwise leave
      // the user watching a panel that never mentions the page they retried.
      if (activePreviewPageNum != null && pageOutputs[activePreviewPageNum] != null) {
        window_.add(activePreviewPageNum);
      }
      const shown = sortedPages.filter(p => window_.has(p));
      const hidden = sortedPages.length - shown.length;

      const parts = [];
      if (hidden > 0) {
        parts.push(
          '--- Chỉ hiển thị các trang gần đây nhất ---\n'
        );
      }
      for (const pg of shown) {
        if (pageOutputs[pg]) parts.push(pageOutputs[pg], '\n\n');
      }

      // Vùng cuộn thật là .panel-body bao ngoài (#translate-output tự giãn theo
      // nội dung). Chỉ tự cuộn xuống cuối khi người dùng đang ở gần cuối —
      // kéo lên đọc đoạn trước thì không giật xuống mỗi lần có chunk mới.
      const scroller = el.closest('.panel-body') || el;
      const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
      el.textContent = parts.join('');
      if (nearBottom) scroller.scrollTop = scroller.scrollHeight;
    });
  }

  function appendPageOutput(pageNum, text) {
    pageOutputs[pageNum] = (pageOutputs[pageNum] || '') + text;

    // Drop page text that has scrolled out of the preview window. Without this,
    // a 2500-page run keeps every page's text alive purely to display none of it.
    const pages = Object.keys(pageOutputs);
    if (pages.length > PREVIEW_PAGE_WINDOW * 2) {
      const stale = pages.map(Number).sort((a, b) => a - b).slice(0, -PREVIEW_PAGE_WINDOW);
      for (const pg of stale) {
        if (pg === activePreviewPageNum) continue; // the page the user is watching
        delete pageOutputs[pg];
      }
    }

    renderFullOutput();
  }

  function togglePagePreview(pageNum) {
    const el = document.getElementById(`page-preview-${pageNum}`);
    const btn = document.getElementById(`page-btn-preview-${pageNum}`);
    if (el) {
      el.classList.toggle('open');
      if (btn) {
        btn.textContent = el.classList.contains('open') ? '✕ Ẩn văn bản' : '📄 Xem văn bản';
      }
    }
  }

  // ── Shared core: extract + translate a single page ──────────────
  // Ghép trang và kiểm tra cặp gốc–dịch dùng chung với Lịch sử (history-format.js),
  // để bản xem trước, file .md và dữ liệu Lịch sử không lệch nhau.
  const { hasBilingualSections, buildFullMarkdown } = window.HistoryFormat;

  // requestId đã nhận ít nhất một chunk stream. Đã stream thì khung xem trực
  // tiếp có đủ nội dung rồi, không nối thêm toàn văn lần nữa (in lặp đôi).
  const streamedRequestIds = new Set();

  function throwIfAborted(signal) {
    if (signal?.aborted) throw new Error('Đã hủy');
  }

  /**
   * Chỉ gửi cho main những trường nó thật sự dùng khi gọi AI. Trước đây gửi cả
   * bản cài đặt (mẫu prompt ~34 KB, recentFiles...) theo MỖI yêu cầu OCR/dịch.
   * Khoá API không nằm ở đây: main tự đọc từ cài đặt đã lưu.
   */
  function aiRequestSettings(s = {}) {
    return {
      aiProvider: s.aiProvider,
      model: s.model,
      vertexAI: { model: s.vertexAI?.model },
      geminiAPI: { model: s.geminiAPI?.model },
      openaiCompatible: { model: s.openaiCompatible?.model },
      customPrompt: s.customPrompt || '',
      sourceLanguage: s.sourceLanguage || 'auto',
      translateLanguage: s.translateLanguage,
      translateMode: s.translateMode,
      bilingual: s.bilingual,
    };
  }

  /** Trường DocxGenerator dùng (font, cỡ chữ, khổ giấy, ngôn ngữ, chế độ). */
  function docxRequestSettings(s = {}) {
    return {
      outputFont: s.outputFont,
      outputFontSize: s.outputFontSize,
      pageSize: s.pageSize,
      translateLanguage: s.translateLanguage,
      translateMode: s.translateMode,
      bilingual: s.bilingual,
    };
  }

  // ── Điều phối yêu cầu API ───────────────────────────────────────
  // "Delay giữa các request" trước đây chỉ chờ trước khi đưa TRANG tiếp theo
  // vào hàng đợi, trong khi mỗi trang gọi hai yêu cầu (OCR rồi dịch) và "Thử
  // lại" không đi qua hàng đợi đó — chọn 12 giây vẫn vượt 5 request/phút của
  // bản Free. Giờ MỌI yêu cầu (OCR, dịch, thử lại) đều xin lượt ở đây, mỗi lượt
  // cách lượt trước ít nhất requestDelayMs. Tạm dừng cũng chặn ở đây, nên một
  // trang đã OCR xong không tự gọi tiếp bước dịch khi đang dừng.
  let nextRequestAt = 0;

  /** Khoảng nghỉ (ms) giữa hai yêu cầu theo cài đặt; ô trống/hỏng = 2 giây. */
  function requestDelayMsOf(settings) {
    // `?? 2` không bắt được chuỗi rỗng, nên trước đây ô để trống làm khoảng
    // nghỉ chống giới hạn RPM về 0.
    const raw = settings?.requestDelaySec;
    const sec = Number(raw);
    return (raw === '' || raw == null || !Number.isFinite(sec) || sec < 0 ? 2 : sec) * 1000;
  }

  async function waitForRequestSlot(settings, signal) {
    const gap = requestDelayMsOf(settings);
    for (;;) {
      throwIfAborted(signal);
      if (isPaused && runActive) {
        await sleep(300);
        continue;
      }
      const now = Date.now();
      // JS chạy một luồng: kiểm tra và giữ chỗ trong cùng một nhịp, nên hai
      // trang song song không lấy chung một lượt.
      if (now >= nextRequestAt) {
        nextRequestAt = now + gap;
        return;
      }
      await sleep(Math.min(nextRequestAt - now, 300));
    }
  }

  /**
   * Khoá cho văn bản OCR giữ lại khi bước dịch lỗi: chỉ dùng lại khi prompt
   * trích xuất vẫn y hệt (đổi prompt thì OCR lại).
   */
  function ocrKeyOf(settings) {
    const text = String(settings?.customPrompt || '');
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return `p${text.length}-${h.toString(36)}`;
  }

  /** Văn bản OCR còn dùng được của một trang lỗi ở bước dịch (hoặc null). */
  function reusableOcrOf(result, settings) {
    if (!result || !result.error || typeof result.ocrMarkdown !== 'string') return null;
    if (!result.ocrMarkdown.trim() || result.ocrKey !== ocrKeyOf(settings)) return null;
    return result.ocrMarkdown;
  }

  /**
   * OCR rồi dịch một trang.
   * @param {string|null} reusedOcr văn bản OCR giữ lại từ lần trước (bước dịch
   *   lỗi): có thì bỏ qua kết xuất ảnh và OCR, chỉ gọi lại bước dịch.
   * Lỗi ở bước dịch mang theo err.ocrMarkdown / err.ocrKey để nơi gọi lưu vào
   * checkpoint — thử lại hay chạy tiếp không phải trả tiền OCR lần nữa.
   */
  async function processPageCore(pageNum, buffer, settings, idSuffix = '', reusedOcr = null, signal = null) {
    ensurePageCard(pageNum);
    const card = document.getElementById(`page-card-${pageNum}`);
    const statusText = document.getElementById(`page-status-${pageNum}`);
    const retryLabel = idSuffix ? ' (Thử lại)' : '';

    let result = { page: pageNum, markdown: '', skipped: false, error: null };

    if (typeof reusedOcr === 'string' && reusedOcr.trim()) {
      if (card) {
        card.className = 'page-progress-card status-extracting';
        if (statusText) statusText.textContent = `🔍 Dùng lại văn bản đã trích xuất${retryLabel}...`;
      }
      appendPageOutput(pageNum, `--- Dùng lại văn bản đã trích xuất của trang ${pageNum}${retryLabel} (không gọi OCR lại) ---\n`);
      result.markdown = reusedOcr;
      appendPageOutput(pageNum, result.markdown + '\n');
    } else {
      if (card) {
        card.className = 'page-progress-card status-extracting';
        if (statusText) statusText.textContent = `🔍 Đang trích xuất${retryLabel}...`;
        const prog = document.getElementById(`page-progress-bar-container-${pageNum}`);
        if (prog) prog.style.display = 'block';
      }

      appendPageOutput(pageNum, `--- Đang trích xuất văn bản gốc trang ${pageNum}${retryLabel} ---\n`);

      // Huỷ trong lúc đang kết xuất ảnh thì không được gửi yêu cầu OCR nữa.
      throwIfAborted(signal);
      await waitForRequestSlot(settings, signal);
      const extractRequestId = createRequestId(`extract${idSuffix}`, pageNum);
      result = await extractPageTextViaMain(pageNum, buffer, settings, extractRequestId);

      if (result.error) throw new Error(result.error);
      if (!streamedRequestIds.delete(extractRequestId)) {
        appendPageOutput(pageNum, result.markdown + '\n');
      }
    }

    // Optional Translation Step
    if (settings.translateLanguage && settings.translateLanguage !== '') {
      const ocrText = result.markdown;
      try {
        if (card) {
          card.className = 'page-progress-card status-translating';
          if (statusText) statusText.textContent = '🔄 Đang dịch...';
        }

        if (wantsBilingual(settings)) {
          appendPageOutput(pageNum, `\n\n--- Bản dịch song ngữ trang ${pageNum} ---\n\n`);
        } else {
          appendPageOutput(pageNum, `\n\n--- Bản dịch trang ${pageNum} (${settings.translateLanguage}) ---\n\n`);
        }

        // Huỷ giữa bước OCR và bước dịch: không gửi thêm yêu cầu dịch.
        throwIfAborted(signal);
        await waitForRequestSlot(settings, signal);
        const translateRequestId = createRequestId(`translate${idSuffix}`, pageNum);
        const translateResult = await translatePageViaMain({
          pageNum,
          text: result.markdown,
          targetLang: settings.translateLanguage,
          settings,
          requestId: translateRequestId,
        });

        if (!translateResult) throw new Error('Bản dịch rỗng');

        const translatedText = typeof translateResult === 'string' ? translateResult : translateResult.text;
        const hasSections = wantsBilingual(settings) && hasBilingualSections(translateResult);
        // Model trả về rỗng cho một trang CÓ chữ là lỗi, không phải "thành công":
        // để lọt thì trang bị tính xong và ghép chữ "undefined" vào bản dịch.
        // Trang trắng thật (OCR không ra chữ) thì bản dịch rỗng là đúng.
        const sourceHasText = typeof result.markdown === 'string' && result.markdown.trim() !== '';
        if (!hasSections && sourceHasText
            && (typeof translatedText !== 'string' || translatedText.trim() === '')) {
          throw new Error('Bản dịch rỗng');
        }
        if (hasSections) {
          result.markdown = translatedText || '';
          result.bilingualSections = translateResult.bilingualSections;
        } else {
          result.markdown = typeof translatedText === 'string' ? translatedText : '';
        }
        if (!streamedRequestIds.delete(translateRequestId)) {
          appendPageOutput(pageNum, result.markdown + '\n');
        }
      } catch (err) {
        // OCR đã xong và đã trả tiền: gắn văn bản OCR vào lỗi để lần thử lại
        // chỉ phải dịch. Huỷ thì không cần giữ.
        if (!signal?.aborted && typeof ocrText === 'string' && ocrText.trim()) {
          err.ocrMarkdown = ocrText;
          err.ocrKey = ocrKeyOf(settings);
        }
        throw err;
      }
    }

    successPageCount++;

    // Update card to success
    if (card) {
      card.className = 'page-progress-card status-success';
      if (statusText) statusText.textContent = '✅ Hoàn thành';
      const prog = document.getElementById(`page-progress-bar-container-${pageNum}`);
      if (prog) prog.style.display = 'none';

      const btn = document.getElementById(`page-btn-preview-${pageNum}`);
      if (btn) btn.style.display = 'block';

      const previewEl = document.getElementById(`page-preview-${pageNum}`);
      if (previewEl) previewEl.textContent = result.markdown;
    }

    return result;
  }

  // ── Main conversion flow ────────────────────────────────────────

  /**
   * Stitch finished pages into one markdown document.
   *
   * Both the end of a run and a retry need exactly this, and they used to carry
   * their own copy — which is how a formatting change could land in one and not
   * the other. Callers pass an already page-sorted array.
   */
  /**
   * Số trang GỐC của đúng những trang có mặt trong buildFullMarkdown.
   *
   * buildFullMarkdown bỏ qua trang lỗi và trang bị bỏ qua. Khi tải lại file Word
   * từ Lịch sử, chỗ tách trang đánh số lại theo thứ tự khối nên trang gốc 5 bị
   * ghi thành trang 3. Trước 1.2.11 không ai thấy vì chân trang chưa in số trang
   * gốc; giờ in ra rồi thì sai này đập vào mắt.
   */
  function collectPageNumbers(results) {
    return (results || [])
      .filter(r => r && !r.skipped && !r.error)
      .map(r => r.page);
  }

  async function startConvert(filePath, selectedPages) {
    // Một lần dịch đang chạy thật sự (chưa huỷ, chưa tổng kết) thì không cho
    // bắt đầu lần thứ hai chồng lên: hai lần chạy dùng chung bộ đếm, listener
    // và checkpoint sẽ phá dữ liệu của nhau.
    if (cancelFinalizing) {
      UIManager.toast('Đang tổng kết lần dịch vừa huỷ, đợi vài giây rồi thử lại.', 'warning');
      return;
    }
    if (isRunning()) {
      UIManager.toast('Đang có một lần dịch chạy. Hãy đợi xong hoặc bấm Huỷ trước.', 'warning');
      return;
    }
    // Không có trang nào thì không có gì để dịch: tránh thẻ "Trang undefined",
    // tiến độ NaN% và một mục Lịch sử "hoàn tất" rỗng.
    if (!Array.isArray(selectedPages) || selectedPages.length === 0) {
      UIManager.toast('Chưa chọn trang nào để dịch.', 'warning');
      return;
    }
    const mySeq = ++runSeq;
    runActive = true;
    runAccountingPending = true;
    // Chiếm chỗ ngay từ đầu: Huỷ bấm trong lúc đang hỏi "Chạy tiếp" vẫn phải
    // chờ được lần chạy này.
    let finishLoop;
    runLoopDone = new Promise(r => { finishLoop = r; });

    // ── CRITICAL: Kill any previous run before starting ──────────
    // If a prior conversion is still in-flight (e.g. user cancelled doc A
    // and immediately started doc B), we must ensure ALL stale requests
    // are fully aborted and listeners are removed before proceeding.
    // Đặt về null ngay (trước mọi await) để isRunning() chặn lần bấm thứ hai
    // trong lúc lần này còn đang đọc cài đặt / hỏi "Chạy tiếp".
    if (abortController && !abortController.signal.aborted) {
      abortController.abort();
    }
    abortController = null;

    let settings;
    try {
      settings = await window.api.settings.load();
    } catch (err) {
      runActive = false;
      runAccountingPending = false;
      finishLoop();
      UIManager.toast(`Lỗi: ${err.message}`, 'error');
      return;
    }

    window.api.ai.abortAll();
    window.api.removeAllListeners('extract:chunk');
    window.api.removeAllListeners('translate:chunk');
    window.api.removeAllListeners('usage:stats');
    activeRequestIds.clear();
    streamedRequestIds.clear();
    retryOverrides.clear();

    // Offer to continue an earlier run on this same document instead of paying
    // for every page again. Declining starts fresh and drops the old checkpoint.
    let resumed;
    try {
      resumed = await offerResume(filePath, selectedPages, settings);
    } catch {
      resumed = null;
    }
    if (resumed === 'cancel' || mySeq !== runSeq) {
      // Đóng hộp thoại = không làm gì cả: không xoá checkpoint, không gọi API.
      if (mySeq !== runSeq) return;
      runActive = false;
      runAccountingPending = false;
      finishLoop();
      return;
    }
    // Chỉ chuyển sang màn hình tiến độ sau khi đã hỏi "Chạy tiếp": chuyển
    // trước thì người dùng thấy số liệu của lần cũ nháy lên sau hộp thoại.
    UIManager.showView('convert');

    abortController = new AbortController();
    const myController = abortController;
    isPaused = false;
    const pauseBtn = document.getElementById('btn-pause-resume');
    if (pauseBtn) {
      pauseBtn.textContent = '⏸ Tạm dừng';
      pauseBtn.style.display = '';
    }
    const cancelBtn = document.getElementById('btn-cancel-convert');
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.style.display = '';
    }
    startTime = Date.now();
    if (elapsedTimer) clearInterval(elapsedTimer);
    elapsedTimer = setInterval(updateElapsed, 1000);
    lastOutputPath = null;
    currentRunId = resumed ? resumed.runId : createRunId();
    // Bản sao: "Thử lại" push vào currentPageResults; dùng chung mảng với
    // resumed.doneResults thì lúc tổng kết trang đó bị ghép vào hai lần.
    currentPageResults = resumed ? [...resumed.doneResults] : [];
    runDoneResults.clear();
    if (resumed) for (const r of resumed.doneResults) runDoneResults.set(r.page, r);
    // Khong reset o day thi id cua TAI LIEU TRUOC con sot lai: mo file moi roi
    // huy ngay se tuong la da luu lich su va bo qua nhanh ghi thong ke.
    currentHistoryId = null;
    resumedPageCount = resumed ? resumed.doneResults.length : 0;
    // Chay tiep: cac trang lan truoc da xong van tinh la thanh cong.
    successPageCount = resumed ? resumed.doneResults.length : 0;
    pageTimeCount = 0;
    pageTimeTotalMs = 0;
    totalInputTokens = 0;
    totalOutputTokens = 0;
    totalCostUSD = 0;
    updateUsageDisplay();
    runSettings = settings;
    runFilePath = filePath;
    runTotalPages = selectedPages.length;
    runSelectedPages = [...selectedPages];
    lastInputPath = filePath;

    // Capture the runId for this specific conversion so that listeners
    // can reject stale data if a new run starts before this one finishes.
    const thisRunId = currentRunId;

    // Register event listeners dynamically for this conversion run
    window.api.on('extract:chunk', ({ requestId, chunk }) => {
      if (runSeq !== mySeq) return; // Stale run — drop
      if (!activeRequestIds.has(requestId)) return;
      const parts = requestId.split(':');
      const pageNum = parseInt(parts[2]);
      if (!isNaN(pageNum)) {
        streamedRequestIds.add(requestId);
        appendPageOutput(pageNum, chunk);
      }
    });

    window.api.on('translate:chunk', ({ requestId, chunk }) => {
      if (runSeq !== mySeq) return; // Stale run — drop
      if (!activeRequestIds.has(requestId)) return;
      const parts = requestId.split(':');
      const pageNum = parseInt(parts[2]);
      if (!isNaN(pageNum)) {
        streamedRequestIds.add(requestId);
        appendPageOutput(pageNum, chunk);
      }
    });

    runUsageListener = ({ usageStats, requestId }) => {
      if (runSeq !== mySeq) return; // Stale run — drop
      if (!usageStats) return;
      // Chỉ nhận yêu cầu của chính lần chạy này. Yêu cầu "Thử lại" có listener
      // riêng (retryPage) — nhận cả ở đây là cộng token/chi phí hai lần. Sự
      // kiện không có requestId thì không biết của ai: bỏ, đừng cộng bừa.
      if (typeof requestId !== 'string') return;
      const [rid, type] = requestId.split(':');
      if (rid !== thisRunId || (type || '').endsWith('-retry')) return;
      totalInputTokens += usageStats.inputTokens || 0;
      totalOutputTokens += usageStats.outputTokens || 0;
      totalCostUSD += usageStats.costUSD || 0;
      updateUsageDisplay();
    };
    window.api.on('usage:stats', runUsageListener);

    // Reset status outputs — clear ALL keys from previous runs to prevent memory leak
    Object.keys(pageOutputs).forEach(k => delete pageOutputs[k]);
    activePreviewPageNum = selectedPages[0];
    // Deliberately NOT pre-seeding every page: the preview window shows the
    // highest-numbered pages that have output, so seeding all 2500 up front
    // would park the window on empty trailing pages and show nothing at all.

    // Update UI
    document.getElementById('convert-title').textContent = '⏳ Đang xử lý tài liệu...';
    document.getElementById('translate-output').textContent = '';
    // Set initial active progress status for better UX
    updateProgress(0.0, '⚙️ Đang phân tích tài liệu...');
    updateElapsed();
    document.getElementById('progress-estimated').textContent = 'Còn: Đang tính...';
    document.getElementById('translate-pulse').style.display = 'flex';

    // Prepare the progress cards. Below the threshold every card is rendered up
    // front as before; above it they are created on demand and old finished ones
    // are dropped (see ensurePageCard), because 2500 cards is ~20k DOM nodes and
    // freezes the window before the first page is even sent.
    setupPageProgress(selectedPages, settings);

    // Set first card active immediately
    ensurePageCard(selectedPages[0]);
    selectPageCard(selectedPages[0]);

    const dpi = settings.dpi || 300;
    const total = selectedPages.length;
    // Pages recovered from a checkpoint already count as done for the progress bar.
    let processed = resumed ? resumed.doneResults.length : 0;

    // Mot trang vua xong — dung chung cho ca nhanh thanh cong lan nhanh loi,
    // vi ca hai deu phai day thanh tien do va ETA giong het nhau.
    const advancePageProgress = (pageStart) => {
      processed++;
      const tookMs = Date.now() - pageStart;
      pageTimeCount++;
      pageTimeTotalMs += tookMs;
      peakProgress = Math.max(peakProgress, 0.1 + (processed / total) * 0.8);
      updateProgress(peakProgress, `Trang ${processed}/${total}`);
      updateElapsed();
      updateETA(processed, total);
    };
    let peakProgress = 0; // High-water mark — progress bar chỉ tăng, không bao giờ giảm

    // Let a future run find this checkpoint and know what document it belongs to.
    if (currentRunId && window.api?.checkpoint?.saveMeta) {
      window.api.checkpoint.saveMeta(currentRunId, {
        filePath,
        totalPages: selectedPages.length,
        // Danh sách trang của LẦN CHẠY NÀY, để khôi phục sau sự cố không kéo
        // theo trang của lần chọn trước còn trong cùng checkpoint.
        selectedPages: [...selectedPages],
        startedAt: Date.now(),
        // Lưu kèm cấu hình đang dùng để nếu app bị tắt giữa chừng, lần mở sau
        // vẫn ghi đúng ngôn ngữ và model vào Lịch sử thay vì đoán theo cài đặt
        // hiện tại (có thể đã đổi).
        sourceLang: settings.sourceLanguage || 'auto',
        targetLang: settings.translateLanguage,
        translateMode: resolveTranslateMode(settings),
        model: ProviderUtils.resolveProviderModel(settings),
        // Chạy tiếp sinh thêm trang mới, nên lần dịch này lại cần được ghi
        // vào Lịch sử nếu bị đứt.
        historySavedAt: null,
        // Số trang lấy lại từ phiên trước và chi phí của phiên này, để khôi
        // phục sau sự cố không cộng trùng trang hay ghi chi phí bằng 0.
        resumedPageCount: resumed ? resumed.doneResults.length : 0,
        usage: { totalTokens: 0, costUSD: 0, elapsedMs: 0 },
      }).catch(() => { /* metadata is a convenience, never fail the run over it */ });
    }

    if (resumed) {
      // Show the recovered pages as already finished instead of silently skipping them.
      // Chế độ lười chỉ giữ CARD_KEEP_ALIVE thẻ, nên dựng hàng nghìn thẻ rồi
      // xoá ngay trong một nhịp chỉ làm khựng giao diện: dựng phần cuối thôi.
      const shownResumed = cardsAreLazy
        ? resumed.doneResults.slice(-CARD_KEEP_ALIVE)
        : resumed.doneResults;
      for (const r of shownResumed) {
        ensurePageCard(r.page);
        const card = document.getElementById(`page-card-${r.page}`);
        const statusText = document.getElementById(`page-status-${r.page}`);
        if (card) card.className = 'page-progress-card status-success';
        if (statusText) statusText.textContent = '✅ Đã dịch (lần trước)';
        const previewBtn = document.getElementById(`page-btn-preview-${r.page}`);
        if (previewBtn) previewBtn.style.display = 'block';
        const previewEl = document.getElementById(`page-preview-${r.page}`);
        if (previewEl) previewEl.textContent = r.markdown || '';
      }
      UIManager.toast(`Chạy tiếp: bỏ qua ${resumed.doneResults.length} trang đã dịch xong`, 'info');
    }

    try {
      const ext = filePath.split('.').pop().toLowerCase();
      let pageItems = [];

      if (ext === 'pdf') {
        // Step 1: Just get the list of pages. Rendering will happen on-demand per page.
        // Dùng đúng danh sách trang được truyền vào, không đọc lại lựa chọn
        // hiện tại của PDFRenderer (có thể đã đổi).
        pageItems = selectedPages
          .filter(p => !resumed || !resumed.donePages.has(p))
          .map(p => ({ pageNum: p, buffer: null, ocrMarkdown: resumed?.ocrByPage?.get(p) || null }));
      } else {
        // Bản desktop chỉ đọc PDF; không chặn ở đây thì vòng chạy rỗng và lưu
        // một mục Lịch sử "hoàn tất" không có trang nào.
        throw new Error('Định dạng không được hỗ trợ — chỉ dịch được file PDF.');
      }

      if (myController.signal.aborted) return;

      // Step 2: Extract and translate pages using worker pool queue
      document.getElementById('convert-status').textContent = 'Đang đọc và dịch tài liệu bằng AI...';

      const processPage = async ({ pageNum, buffer, ocrMarkdown }) => {
        const pageStart = Date.now();
        try {
          let currentBuffer = buffer;
          // Có văn bản OCR giữ lại từ lần trước thì không cần ảnh trang.
          if (ext === 'pdf' && !currentBuffer && !ocrMarkdown) {
             throwIfAborted(myController.signal);
             updateProgress(peakProgress, `📸 Đang kết xuất hình ảnh trang ${pageNum}/${total}...`);
             currentBuffer = await window.PDFRenderer.renderPageForOCR(pageNum, dpi);
          }
          updateProgress(peakProgress, `⚡ Đang xử lý trang ${pageNum}/${total}...`);
          const result = await processPageCore(pageNum, currentBuffer, settings, '', ocrMarkdown || null, myController.signal);
          currentBuffer = null; // Free memory

          // Giữ trong bộ nhớ trước, rồi mới ghi đĩa (xem runDoneResults).
          if (runSeq === mySeq) runDoneResults.set(result.page, result);
          // Persist before anything else can go wrong with the rest of the run.
          await saveCheckpoint(result);
          saveRunUsage(thisRunId);

          advancePageProgress(pageStart);

          return result;
        } catch (err) {
          // Trang dừng vì người dùng bấm Huỷ không phải trang lỗi: không ghi
          // bản ghi lỗi vào checkpoint, không hiện nút Thử lại.
          if (myController.signal.aborted) {
            return { page: pageNum, markdown: '', skipped: false, error: 'Đã hủy', aborted: true };
          }
          ensurePageCard(pageNum);
          const card = document.getElementById(`page-card-${pageNum}`);
          const statusText = document.getElementById(`page-status-${pageNum}`);
          if (card) {
            card.className = 'page-progress-card status-error';
            if (statusText) statusText.textContent = `❌ Lỗi: ${err.message}`;
            const prog = document.getElementById(`page-progress-bar-container-${pageNum}`);
            if (prog) prog.style.display = 'none';
            const retryBtn = document.getElementById(`page-btn-retry-${pageNum}`);
            if (retryBtn) retryBtn.style.display = 'block';
          }
          appendPageOutput(pageNum, `\n\n[Lỗi xử lý trang: ${err.message}]\n`);
          
          advancePageProgress(pageStart);

          const failed = { page: pageNum, markdown: '', skipped: false, error: err.message };
          if (err.ocrMarkdown) {
            failed.ocrMarkdown = err.ocrMarkdown;
            failed.ocrKey = err.ocrKey;
          }
          // Record failures too, so a resumed run knows which pages still need work.
          await saveCheckpoint(failed);
          // Trang lỗi ở bước dịch vẫn đã tốn token OCR: ghi chi phí ngay, để app
          // tắt trước trang thành công kế tiếp thì lần mở sau vẫn ghi đúng.
          saveRunUsage(thisRunId);
          return failed;
        }
      };

      // Respect user setting directly
      let limit = parseInt(settings.concurrentPages) || 2;
      concurrentPagesForETA = limit;
      console.log('Tiến trình dịch chạy song song tối đa:', limit, 'trang');

      const executing = new Set();
      const results = [];
      // Khoảng nghỉ chống giới hạn RPM giờ áp cho từng YÊU CẦU API (xem
      // waitForRequestSlot), không áp cho từng trang nữa.
      requestDelayForETA = requestDelayMsOf(settings);
      requestsPerPageForETA = settings.translateLanguage ? 2 : 1;
      loopStartedAt = Date.now();

      for (const item of pageItems) {
        if (myController.signal.aborted) break;

        // Wait if paused
        while (isPaused && !myController.signal.aborted) {
          await sleep(500);
        }

        if (myController.signal.aborted) break;

        const taskPromise = Promise.resolve().then(() => processPage(item));
        results.push(taskPromise);
        executing.add(taskPromise);

        const clean = () => executing.delete(taskPromise);
        taskPromise.then(clean, clean);

        if (executing.size >= limit) {
          await Promise.race(executing);
        }
      }

      const pageResults = await Promise.all(results);
      // Guard: if cancelled while awaiting final promises, bail out immediately.
      // What was finished is already on disk — recoverable rather than discarded.
      // Phần tổng kết khi huỷ do handleCancellationImmediate làm, sau khi chờ
      // vòng này kết thúc (runLoopDone).
      if (myController.signal.aborted) return;

      // Pages recovered from a checkpoint were never re-run, so they are absent
      // from pageResults — merge them back in or a resumed run loses them.
      if (resumed) pageResults.push(...resumed.doneResults);

      // "Thử lại" xong trong lúc vòng chính còn chạy: kết quả thử lại thắng
      // kết quả lỗi ban đầu, không thì trang vừa sửa biến mất khỏi Word/Lịch sử.
      for (let i = 0; i < pageResults.length; i++) {
        const override = retryOverrides.get(pageResults[i].page);
        if (override && !override.error && !override.skipped) pageResults[i] = override;
      }
      retryOverrides.clear();

      // Ensure results are sorted numerically by page number
      pageResults.sort((a, b) => a.page - b.page);
      currentPageResults = pageResults; // Store for retry access

      // Aggregate full markdown for history
      lastFullMarkdown = buildFullMarkdown(pageResults);
      lastPageNumbers = collectPageNumbers(pageResults);
      lastInputPath = filePath;
      lastOutputPath = null;
      currentHistoryId = null;

      const elapsed = Date.now() - startTime;
      const successCount = pageResults.filter(r => !r.error && !r.skipped).length;
      const pct = Math.round((successCount / pageResults.length) * 100);
      // Truoc day lan chay nao cung ghi success: true, nen tai lieu 10 trang
      // hong 5 trang van hien y het nhu dich tron ven.
      const runStatus = successCount === pageResults.length ? 'completed' : 'partial';

      // Save history immediately (outputPath starts empty)
      // Guard: double-check we haven't been aborted between the promise resolution and here
      if (myController.signal.aborted) return;
      // Từ đây lần chạy đã xong, chỉ còn tổng kết: Huỷ / Esc trong 5 giây chờ
      // chuyển màn hình không được ghi thêm một bản "đã huỷ" nữa.
      abortController = null;
      // Dịch xong: Tạm dừng/Huỷ không còn tác dụng gì, đừng để nút nằm đó.
      const doneCancelBtn = document.getElementById('btn-cancel-convert');
      if (doneCancelBtn) doneCancelBtn.style.display = 'none';
      const donePauseBtn = document.getElementById('btn-pause-resume');
      if (donePauseBtn) donePauseBtn.style.display = 'none';
      let historyError = null;
      // Tổng token/chi phí được chụp ngay khi dựng đối số dưới đây (đồng bộ),
      // nên phải tắt cờ ngay lúc này chứ không đợi IPC xong: usage của "Thử lại"
      // về trong lúc chờ IPC không nằm trong ảnh chụp, phải ghi thống kê riêng.
      runAccountingPending = false;
      try {
        currentHistoryId = await window.api.history.add({
          inputFile: filePath,
          inputType: filePath.split('.').pop().toLowerCase(),
          pageCount: total,
          pagesProcessed: successCount,
          // Lich su giu tong de nguoi dung thay "10/10"; thong ke chi nhan
          // phan dich trong lan chay nay.
          pagesDelta: Math.max(0, successCount - resumedPageCount),
          sourceLang: settings.sourceLanguage || 'auto',
          targetLang: settings.translateLanguage,
          translateMode: resolveTranslateMode(settings),
          model: ProviderUtils.resolveProviderModel(settings),
          totalTokens: totalInputTokens + totalOutputTokens,
          costUSD: totalCostUSD,
          elapsedMs: elapsed,
          outputPath: '',
          success: runStatus === 'completed',
          status: runStatus,
          runId: thisRunId,
          markdownContent: HistoryFormat.encode(pageResults),
          pageNumbers: lastPageNumbers
        });
      } catch (err) {
        historyError = err;
        console.error('Không thể lưu lịch sử:', err);
      }

      // Chỉ xoá checkpoint SAU khi lịch sử đã lưu xong. Trước đây xoá ngay khi
      // dịch xong, nên app sập giữa lúc lưu là mất trắng 2500 trang vừa trả
      // tiền API. Nếu lưu lịch sử hỏng thì giữ checkpoint lại để còn chạy tiếp.
      // Còn trang lỗi (partial) cũng giữ, để mở lại tài liệu vẫn "Chạy tiếp"
      // được đúng những trang lỗi; đánh dấu đã ghi Lịch sử để lần khởi động
      // sau không ghi trùng một mục "gián đoạn".
      // Chạy tiếp một phần trang: checkpoint dùng chung runId có thể còn trang
      // đã trả tiền nằm ngoài lần chọn này (ví dụ lần trước xong 1–5, lần này
      // chỉ chọn 1–3). Xoá cả checkpoint là mất các trang đó.
      let checkpointHasOtherPages = false;
      if (resumed && currentHistoryId && runStatus === 'completed') {
        const sel = new Set(selectedPages);
        const saved = await loadCheckpoint(thisRunId);
        checkpointHasOtherPages = saved.some(r => !sel.has(r.page) && !r.error && !r.skipped);
      }
      if (currentHistoryId && runStatus === 'completed' && !checkpointHasOtherPages) {
        await clearCheckpoint(thisRunId);
      } else if (currentHistoryId) {
        window.api.checkpoint?.saveMeta?.(thisRunId, { historySavedAt: Date.now() })
          .catch(() => { /* bỏ qua */ });
      } else {
        console.warn('[checkpoint] giữ lại vì chưa lưu được lịch sử');
      }

      updateProgress(1.0, 'Dịch hoàn tất! Đang chuyển sang báo cáo sau 5 giây...');

      // Show complete screen
      document.getElementById('stat-pages').textContent = pageResults.length;
      document.getElementById('stat-time').textContent = UIManager.formatTime(elapsed);
      
      const isPartial = runStatus !== 'completed';
      // Không trang nào dịch được: không có gì để lưu hay xem.
      const hasAnySuccess = successCount > 0;
      const successValEl = document.getElementById('stat-success');
      if (successValEl) {
        successValEl.textContent = `${pct}%`;
        successValEl.classList.remove('text-danger', 'text-success', 'text-warning');
        successValEl.classList.add(successCount === 0 ? 'text-danger' : (isPartial ? 'text-warning' : 'text-success'));
      }

      // Display cost
      const costEl = document.getElementById('stat-cost');
      if (costEl) {
        costEl.textContent = `$${totalCostUSD.toFixed(4)}`;
      }

      // Restore complete screen defaults for Successful state
      const iconContainer = document.getElementById('complete-icon-container');
      if (iconContainer) {
        iconContainer.className = 'success-icon-wrapper mb-md';
        iconContainer.innerHTML = `
          <svg class="success-checkmark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52">
            <circle class="success-checkmark-circle" cx="26" cy="26" r="25" fill="none"/>
            <path class="success-checkmark-check" fill="none" d="M14.1 27.2l7.1 7.2 16.7-16.8"/>
          </svg>
        `;
      }

      const completeTitle = document.getElementById('complete-title');
      if (completeTitle) {
        completeTitle.innerHTML = !hasAnySuccess
          ? `<span style="font-style: italic; color: var(--danger);">Bản dịch</span> không thành công.`
          : isPartial
          ? `<span style="font-style: italic; color: var(--warning);">Bản dịch</span> chưa trọn vẹn.`
          : `<span style="font-style: italic; color: var(--accent);">Bản dịch</span> đã sẵn sàng.`;
      }

      // Có trang lỗi thì nói rõ, đừng báo "thành công" như dịch trọn vẹn.
      const failedCount = pageResults.length - successCount;
      let subtitle = !hasAnySuccess
        ? `Không dịch được trang nào (${failedCount} trang lỗi). Hãy kiểm tra Cài đặt (khoá API, model) rồi dịch lại hoặc bấm Thử lại từng trang.`
        : isPartial
        ? `Hoàn tất một phần: ${successCount}/${pageResults.length} trang dịch xong, ${failedCount} trang lỗi. Phần đã dịch được giữ lại — mở lại tài liệu này và chọn "Chạy tiếp" để chỉ dịch lại các trang lỗi.`
        : 'Đã dịch thuật tài liệu thành công.';
      if (historyError) subtitle += ' Không lưu được vào Lịch sử — hãy lưu file Word ngay.';
      const completeSubtitle = document.getElementById('complete-subtitle');
      if (completeSubtitle) {
        completeSubtitle.textContent = subtitle;
      }

      document.getElementById('translate-pulse').style.display = 'none';

      // Set button visibilities appropriately (show Save, hide Open)
      const btnSaveDocx = document.getElementById('btn-save-docx');
      const btnOpenDocx = document.getElementById('btn-open-docx');
      const btnExportMarkdown = document.getElementById('btn-export-markdown');
      const btnPreviewTranslation = document.getElementById('btn-preview-translation');
      const btnOpenFolder = document.getElementById('btn-open-folder');
      const btnConvertAnother = document.getElementById('btn-convert-another');

      const exportDisplay = hasAnySuccess ? 'block' : 'none';
      if (btnSaveDocx) btnSaveDocx.style.display = exportDisplay;
      if (btnOpenDocx) btnOpenDocx.style.display = 'none';
      if (btnExportMarkdown) btnExportMarkdown.style.display = exportDisplay;
      if (btnPreviewTranslation) btnPreviewTranslation.style.display = exportDisplay;
      if (btnOpenFolder) btnOpenFolder.style.display = 'none';
      if (btnConvertAnother) btnConvertAnother.style.display = 'block';

      // Wait 5 seconds to let the user review the final translation details
      await sleep(5000);
      // Một lần dịch mới đã bắt đầu trong 5 giây đó: không giành màn hình.
      if (runSeq !== mySeq) return;

      UIManager.showView('complete');
      if (historyError) {
        UIManager.toast(`Dịch xong nhưng không lưu được Lịch sử: ${historyError.message}`, 'error', 8000);
      } else if (!hasAnySuccess) {
        UIManager.toast('Không dịch được trang nào.', 'error', 6000);
      } else if (isPartial) {
        UIManager.toast(`Xong ${successCount}/${pageResults.length} trang — ${failedCount} trang lỗi.`, 'warning', 6000);
      } else {
        UIManager.toast('Dịch thuật thành công và đã lưu lịch sử!', 'success');
      }

      // Desktop notification
      try {
        new Notification('AI Translate', {
          body: isPartial
            ? `Dịch xong ${successCount}/${pageResults.length} trang trong ${UIManager.formatTime(elapsed)}`
            : `Hoàn thành dịch ${pageResults.length} trang trong ${UIManager.formatTime(elapsed)}`,
          icon: './assets/icon.png',
        });
      } catch {}

      // Add to recent files. Bọc riêng: lỗi ở đây không được rơi xuống catch
      // chung, nếu không màn hình hoàn tất bị đẩy về preview dù đã dịch xong.
      try {
        const recentList = await window.api.settings.get('recentFiles') || [];
        await window.api.settings.set('recentFiles',
          [filePath, ...recentList.filter(f => f !== filePath)].slice(0, 50)
        );
      } catch (err) {
        console.warn('Không lưu được danh sách file gần đây:', err);
      }

    } catch (err) {
      if (myController.signal.aborted || runSeq !== mySeq) {
        return;
      }
      UIManager.toast(`Lỗi: ${err.message}`, 'error');
      UIManager.showView('preview');
    } finally {
      finishLoop();
      // Lần chạy cũ đang gỡ (sau Huỷ) không được dọn listener / request của
      // lần chạy mới đã bắt đầu.
      if (runSeq === mySeq) {
        runActive = false;
        if (!myController.signal.aborted) runAccountingPending = false;
        activeRequestIds.clear();
        const pulse = document.getElementById('translate-pulse');
        if (pulse) pulse.style.display = 'none';

        if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }

        // Clean up event listeners to prevent leaks
        window.api.removeAllListeners('extract:chunk');
        window.api.removeAllListeners('translate:chunk');
        // Đã Huỷ thì giữ listener usage:stats: handleCancellationImmediate còn
        // chờ thêm một nhịp để nhận token của các yêu cầu vừa xong rồi mới gỡ.
        // Gỡ đúng listener của vòng chạy (off), không gỡ của "Thử lại".
        if (!myController.signal.aborted && runUsageListener) {
          window.api.off('usage:stats', runUsageListener);
          runUsageListener = null;
        }
      }
    }
  }

  /**
   * Prompts user for a save file destination, generates the DOCX, and updates the history record
   */
  let isSavingDocx = false;
  async function saveDocxFile() {
    // Bấm đúp / bấm lại khi file lớn đang tạo: không mở thêm hộp thoại Lưu và
    // không sinh hai file song song.
    if (isSavingDocx) return false;
    if (!currentPageResults || !currentPageResults.some(r => !r.error && !r.skipped)) {
      UIManager.toast('Không có nội dung để lưu', 'error');
      return false;
    }
    isSavingDocx = true;
    try {
      return await saveDocxFileInner();
    } finally {
      isSavingDocx = false;
    }
  }

  async function saveDocxFileInner() {
    // Chụp dữ liệu của lần dịch NGAY BÂY GIỜ: trong lúc chờ hộp thoại và tạo
    // file, người dùng có thể đã bắt đầu lần dịch khác — kết quả cũ không được
    // ghi vào mục Lịch sử hay nút bấm của lần mới.
    const mySeq = runSeq;
    const pages = currentPageResults;
    const historyId = currentHistoryId;
    const settings = await getExportSettings();
    // Tên gợi ý theo tài liệu ĐÃ DỊCH, không theo tài liệu đang mở (có thể đã
    // đổi sau khi dịch xong).
    const activeFilePath = lastInputPath || PDFRenderer.getCurrentFilePath() || '';
    const baseName = activeFilePath
      ? activeFilePath.split(/[\\/]/).pop().replace(/\.[^/.]+$/, '.docx')
      : 'output.docx';
      
    const outputPath = await window.api.dialog.saveFile(baseName);
    if (!outputPath) {
      UIManager.toast('Đã hủy lưu file', 'warning');
      return false;
    }

    try {
      UIManager.toast('Đang tạo file Word...', 'info');
      await window.api.docx.generate({ pages, settings: docxRequestSettings(settings), outputPath });

      // Update history record with the new output path
      if (historyId) {
        await window.api.history.updateOutputPath({ id: historyId, outputPath });
      }

      UIManager.toast('Đã lưu file Word thành công!', 'success');
      // Đã sang lần dịch khác: không đổi đường dẫn / nút của lần đó.
      if (mySeq !== runSeq) return true;
      lastOutputPath = outputPath;
      
      // Update complete screen action buttons
      const btnSaveDocx = document.getElementById('btn-save-docx');
      const btnOpenDocx = document.getElementById('btn-open-docx');
      const btnOpenFolder = document.getElementById('btn-open-folder');

      if (btnSaveDocx) btnSaveDocx.style.display = 'none';
      if (btnOpenDocx) btnOpenDocx.style.display = 'block';
      if (btnOpenFolder) btnOpenFolder.style.display = 'block';
      
      return true;
    } catch (err) {
      UIManager.toast(`Lỗi khi tạo file Word: ${err.message}`, 'error');
      return false;
    }
  }

  /**
   * Cài đặt dùng khi xuất file: lấy cài đặt hiện tại cho phần trình bày (font,
   * cỡ chữ, khổ giấy) nhưng giữ ngôn ngữ và chế độ của LẦN DỊCH — đổi chế độ
   * sau khi dịch xong rồi mới lưu sẽ ra file không khớp với dữ liệu đã dịch.
   */
  async function getExportSettings() {
    const current = await window.api.settings.load();
    if (!runSettings) return current;
    return {
      ...current,
      translateMode: runSettings.translateMode,
      bilingual: runSettings.bilingual,
      translateLanguage: runSettings.translateLanguage,
      sourceLanguage: runSettings.sourceLanguage,
    };
  }

  // ── Retry a single page (updates currentPageResults for DOCX re-generation) ──
  async function retryPage(pageNum, cardSettingsAtStart) {
    // Thử lại phải kết xuất trang từ ĐÚNG tài liệu của lần dịch. Đã mở tài
    // liệu khác thì trang N bây giờ là trang của file khác.
    if (runFilePath && PDFRenderer.getCurrentFilePath() !== runFilePath) {
      UIManager.toast('Tài liệu đang mở không phải tài liệu của lần dịch này — mở lại đúng file để thử lại.', 'error');
      return;
    }
    // Lần dịch mà trang này thuộc về. Một lần dịch mới bắt đầu trong lúc thử
    // lại (sau khi lần này xong/huỷ) thì kết quả thử lại không được ghi vào
    // checkpoint, kết quả, Lịch sử hay bộ đếm của lần mới.
    const mySeq = runSeq;
    const myRunId = currentRunId;
    const sameRun = () => mySeq === runSeq;
    // Huỷ lần dịch đang chạy thì cũng dừng luôn lần thử lại của nó.
    const signal = runActive ? abortController?.signal : null;

    // Cài đặt mới nhất (người dùng vừa sửa khoá API / model rồi bấm Thử lại),
    // nhưng giữ ngôn ngữ và chế độ của lần dịch để trang khớp với phần còn lại.
    let settings = cardSettingsAtStart;
    try {
      settings = await getExportSettings();
    } catch { /* đọc cài đặt hỏng thì dùng cấu hình lúc bắt đầu dịch */ }
    if (!sameRun()) return;

    const retryBtn = document.getElementById(`page-btn-retry-${pageNum}`);
    if (retryBtn) retryBtn.style.display = 'none';
    pageOutputs[pageNum] = ''; // Reset log
    // Keep the retried page in the preview window even if the run is far past it
    selectPageCard(pageNum);

    // Lần chạy chính gỡ listener 'usage:stats' trong finally, nên nếu không
    // nghe riêng ở đây thì token và chi phí của "Thử lại" biến mất khỏi cả màn
    // hình, Lịch sử lẫn Thống kê. Dùng off() chứ không removeAllListeners để
    // không cắt mất listener của lần chạy đang diễn ra.
    // retryTokens/retryCostUSD: phần CHƯA nằm trong tổng của lần chạy chính
    // (về sau khi lần chạy đã ghi Lịch sử) — phải ghi Thống kê riêng. Phần về
    // khi lần chạy còn chưa ghi Lịch sử thì đã nằm trong tổng của nó; cộng cả
    // hai nơi là tính tiền hai lần.
    let retryTokens = 0;
    let retryCostUSD = 0;
    // Chỉ nhận usage của CHÍNH yêu cầu thử lại trang này. Không lọc thì token
    // của các trang khác đang chạy bị cộng vào (và listener chính cũng cộng).
    const retryIdPattern = new RegExp(`:(extract|translate)-retry:${pageNum}$`);
    const onRetryUsage = ({ usageStats, requestId }) => {
      if (!usageStats) return;
      if (typeof requestId !== 'string' || !retryIdPattern.test(requestId)) return;
      const inTok = usageStats.inputTokens || 0;
      const outTok = usageStats.outputTokens || 0;
      const inRunTotals = sameRun() && runAccountingPending;
      if (!inRunTotals) {
        retryTokens += inTok + outTok;
        retryCostUSD += usageStats.costUSD || 0;
      }
      // Bộ đếm trên màn hình (và mục Lịch sử cập nhật sau đó) là của lần dịch
      // này; lần dịch mới đã bắt đầu thì không cộng vào của nó.
      if (sameRun()) {
        totalInputTokens += inTok;
        totalOutputTokens += outTok;
        totalCostUSD += usageStats.costUSD || 0;
        updateUsageDisplay();
      }
    };
    window.api.on('usage:stats', onRetryUsage);

    // Trang này trước đó hỏng hay đã xong? Chỉ khi hỏng -> xong mới là thêm
    // một trang dịch được, không thì bấm Thử lại nhiều lần sẽ thổi phồng số.
    const prevResult = currentPageResults.find(r => r.page === pageNum);
    const prevFailed = !prevResult || !!prevResult.error || !!prevResult.skipped;
    const filePath = runFilePath || PDFRenderer.getCurrentFilePath();
    let result = null;

    // Lần trước chỉ hỏng ở bước dịch: dùng lại văn bản OCR, không kết xuất
    // ảnh và không trả tiền OCR lần nữa.
    const reusedOcr = reusableOcrOf(prevResult, settings);

    try {
      let buffer = null;
      const ext = filePath ? filePath.split('.').pop().toLowerCase() : 'pdf';

      if (ext !== 'pdf') {
        throw new Error('Định dạng không được hỗ trợ');
      }
      if (!reusedOcr) {
        buffer = await window.PDFRenderer.renderPageForOCR(pageNum, settings.dpi || 300);
      }

      result = await processPageCore(pageNum, buffer, settings, '-retry', reusedOcr, signal);

      // A later line for the same page supersedes the earlier failure on read.
      // Ghi vào checkpoint của ĐÚNG lần dịch chứa trang này.
      await saveCheckpoint(result, myRunId);
      if (!sameRun()) return;
      // Vòng chính chưa xong: ghi lại để nó không đè kết quả này khi tổng kết.
      if (runActive) retryOverrides.set(pageNum, result);
      if (!result.error && !result.skipped) runDoneResults.set(pageNum, result);

      // Update stored results so DOCX output will be correct
      const idx = currentPageResults.findIndex(r => r.page === pageNum);
      if (idx !== -1) {
        currentPageResults[idx] = result;
      } else {
        currentPageResults.push(result);
      }
      // Ensure pages are always sorted by page number
      currentPageResults.sort((a, b) => a.page - b.page);

      // Re-aggregate full markdown
      lastFullMarkdown = buildFullMarkdown(currentPageResults);
      lastPageNumbers = collectPageNumbers(currentPageResults);
      const successCount = currentPageResults.filter(r => !r.skipped && !r.error).length;

      // Thử lại xong hết trang lỗi của lần chạy "partial": mục Lịch sử phải
      // thành "hoàn tất", không thì kẹt mãi ở trạng thái chưa xong.
      const allDone = !runActive && successCount === currentPageResults.length
        && (!runTotalPages || successCount >= runTotalPages);

      // Update database history record with updated successCount, tokens, cost, and markdown
      if (currentHistoryId) {
        try {
          await window.api.history.updateEntry({
            id: currentHistoryId,
            fields: {
              pagesProcessed: successCount,
              totalTokens: totalInputTokens + totalOutputTokens,
              costUSD: totalCostUSD,
              markdownContent: HistoryFormat.encode(currentPageResults),
              pageNumbers: lastPageNumbers,
              ...(allDone ? { status: 'completed', success: true } : {})
            }
          });
        } catch (err) {
          console.error('Không thể cập nhật lịch sử khi thử lại:', err);
        }
      }

      // Mọi trang đã xong sau khi thử lại, và lần chạy đã ghi Lịch sử: không
      // còn gì để "Chạy tiếp", dọn checkpoint.
      if (allDone && currentHistoryId) {
        await clearCheckpoint(myRunId);
      }

      UIManager.toast(`Đã thử lại thành công trang ${pageNum}`, 'success');
    } catch (err) {
      // Thử lại vẫn hỏng ở bước dịch nhưng OCR mới đã xong: giữ văn bản OCR
      // (bộ nhớ + checkpoint) cho lần thử sau.
      if (err.ocrMarkdown && prevResult && (prevResult.error || prevResult.skipped)) {
        prevResult.ocrMarkdown = err.ocrMarkdown;
        prevResult.ocrKey = err.ocrKey;
        await saveCheckpoint({ ...prevResult, error: err.message }, myRunId);
      }
      // Thẻ cùng số trang lúc này là của lần dịch mới: không ghi lỗi cũ lên.
      if (!sameRun()) return;
      const card = document.getElementById(`page-card-${pageNum}`);
      const statusText = document.getElementById(`page-status-${pageNum}`);
      if (card) {
        card.className = 'page-progress-card status-error';
        if (statusText) statusText.textContent = `❌ Lỗi: ${err.message}`;
        const prog = document.getElementById(`page-progress-bar-container-${pageNum}`);
        if (prog) prog.style.display = 'none';
        if (retryBtn) retryBtn.style.display = 'block';
      }
      appendPageOutput(pageNum, `\n\n[Lỗi xử lý trang: ${err.message}]\n`);
    } finally {
      window.api.off('usage:stats', onRetryUsage);

      // Mỗi bản ghi thống kê là một phiên xử lý. Cập nhật Lịch sử không chạm
      // tới Thống kê, nên phải ghi riêng phần vừa phát sinh ở đây — kể cả khi
      // thử lại hỏng sau bước OCR (token OCR vẫn đã bị tính tiền).
      // Lần chạy chính chưa ghi Lịch sử thì token thử lại đã nằm trong tổng
      // của nó, ghi thêm ở đây là cộng hai lần.
      const ok = !!result && !result.error && !result.skipped;
      // Trang thử lại xong khi lần chạy còn chưa ghi Lịch sử thì đã được đếm
      // trong số trang của lần chạy (retryOverrides).
      const stillInRunTotals = sameRun() && runAccountingPending;
      const gainedPage = prevFailed && ok && !stillInRunTotals ? 1 : 0;
      if (retryTokens > 0 || gainedPage) {
        try {
          await window.api.stats.add({
            inputFile: filePath,
            runId: myRunId,
            status: 'retry',
            pageCount: 0,
            pagesProcessed: gainedPage,
            sourceLang: settings.sourceLanguage || 'auto',
            targetLang: settings.translateLanguage,
            model: ProviderUtils.resolveProviderModel(settings),
            totalTokens: retryTokens,
            costUSD: retryCostUSD,
            success: ok,
          });
        } catch (err) {
          console.warn('Không ghi được thống kê khi thử lại:', err.message);
        }
      }
    }
  }

  // ── IPC calls to main process ───────────────────────────────────
  async function extractPageTextViaMain(pageNum, buffer, settings, requestId) {
    activeRequestIds.add(requestId);
    try {
      // Send ArrayBuffer directly — Electron IPC handles binary natively, much faster
      // than Array.from() which creates a huge JS array for multi-MB images
      const uint8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
      // uint8 có thể là một khung nhìn (subarray) của ArrayBuffer lớn hơn: gửi
      // nguyên .buffer là gửi cả phần thừa. Chỉ cắt khi cần, khỏi chép vô ích.
      const rawBuffer = (uint8.byteOffset === 0 && uint8.byteLength === uint8.buffer.byteLength)
        ? uint8.buffer
        : uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
      const result = await window.api.extractPageText({
        pageNum, rawBuffer, settings: aiRequestSettings(settings), requestId,
      });
      return { page: pageNum, markdown: result, skipped: false, error: null };
    } catch (err) {
      return { page: pageNum, markdown: '', skipped: false, error: err.message };
    } finally {
      activeRequestIds.delete(requestId);
    }
  }

  async function translatePageViaMain(opts) {
    activeRequestIds.add(opts.requestId);
    try {
      return await window.api.translateText({ ...opts, settings: aiRequestSettings(opts.settings) });
    } finally {
      activeRequestIds.delete(opts.requestId);
    }
  }

  // ── Progress helpers ────────────────────────────────────────────
  function updateProgress(fraction, label) {
    const pct = Math.round(fraction * 100);
    const fill = document.getElementById('progress-fill');
    if (fill) fill.style.width = `${pct}%`;

    // Số phần trăm lớn và nhãn trạng thái là các phần tử đang hiển thị (bản
    // cũ còn ghi vào #progress-percent / #progress-label ẩn, đã bỏ).
    const pctHuge = document.getElementById('progress-percent-huge');
    if (pctHuge) pctHuge.textContent = pct;
    const labelHuge = document.getElementById('progress-label-huge');
    if (labelHuge) labelHuge.textContent = label || 'Đang chuẩn bị...';
  }

  function updateElapsed() {
    const ms = Date.now() - startTime;
    document.getElementById('progress-elapsed').textContent = `Đã dùng: ${UIManager.formatTime(ms)}`;
  }

  function updateETA(processed, total) {
    const el = document.getElementById('progress-estimated');
    if (!el || pageTimeCount === 0) return;
    const remaining = total - processed;
    if (remaining <= 0) {
      el.textContent = '';
      return;
    }
    // Tổng chạy sẵn thay cho reduce() toàn mảng mỗi trang — reduce là O(n²)
    // trên cả lần chạy.
    const avgMs = pageTimeTotalMs / pageTimeCount;
    // Chia cho số trang chạy song song, nếu không ETA của 2500 trang sẽ dài
    // gấp đôi/gấp ba sự thật và người dùng tưởng app đứng.
    const parallelMs = (avgMs * remaining) / Math.max(1, concurrentPagesForETA);
    // Giới hạn do điều phối: mỗi trang cần requestsPerPage lượt, mỗi lượt cách
    // nhau requestDelay — chạy song song bao nhiêu cũng không nhanh hơn được.
    const throttleMs = remaining * requestsPerPageForETA * requestDelayForETA;
    let etaMs = Math.max(parallelMs, throttleMs);
    // Đủ mẫu rồi thì tin tốc độ hoàn tất thực tế của phiên này (đã gồm cả song
    // song, thời gian chờ lượt và tạm dừng ngắn).
    if (loopStartedAt && pageTimeCount >= Math.max(3, concurrentPagesForETA)) {
      const actualMsPerPage = (Date.now() - loopStartedAt) / pageTimeCount;
      etaMs = actualMsPerPage * remaining;
    }
    etaMs = Math.round(etaMs);
    el.textContent = `Còn ~${UIManager.formatTime(etaMs)}`;
  }

  // Abort-aware sleep: resolves immediately if the AbortController fires during the wait
  function sleep(ms) {
    const signal = abortController?.signal;
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      // Gỡ listener ở CẢ hai lối ra. Trước đây chỉ { once: true } lo cho lối
      // abort; lối bình thường để lại listener, nên một lần chạy 2500 trang
      // tích hàng nghìn listener cùng closure của chúng cho tới khi xong.
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  /**
   * Chế độ nào cần cặp gốc–dịch. Giữ khớp với lib/translate-output-mode.js —
   * renderer không require() được module của main process.
   */
  function resolveTranslateMode(settings = {}) {
    return settings.translateMode
      || (settings.bilingual === false ? 'clean' : 'bilingual');
  }

  function wantsBilingual(settings = {}) {
    const mode = resolveTranslateMode(settings);
    return mode === 'bilingual' || mode === 'two-column';
  }

  function createRunId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function createRequestId(type, pageNum) {
    return `${currentRunId}:${type}:${pageNum}`;
  }

  async function handleCancellationImmediate(mySeq) {
    try {
      // Chờ vòng xử lý dừng hẳn (các trang đang chạy bị huỷ, checkpoint đã ghi
      // xong) rồi mới tổng kết — trước đây tổng kết ngay, nên số trang, token và
      // checkpoint có thể chưa đồng bộ. Có trần thời gian để không treo màn hình
      // nếu một bước kết xuất không chịu dừng.
      await Promise.race([runLoopDone, new Promise(r => setTimeout(r, 15000))]);
      // Thêm một nhịp ngắn cho các sự kiện usage:stats còn trên đường về. Dùng
      // setTimeout thật: sleep() trả về ngay khi đã huỷ.
      await new Promise(r => setTimeout(r, 300));
      // Một lần dịch mới đã bắt đầu trong lúc chờ: không ghi đè màn hình của nó.
      if (mySeq !== runSeq) return;
      // Hết nhịp chờ mới gỡ listener usage:stats của vòng chạy (startConvert
      // cố ý để lại khi đã huỷ).
      if (runUsageListener) {
        window.api.off('usage:stats', runUsageListener);
        runUsageListener = null;
      }
      if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }

      const total = runTotalPages || 1;
      const settings = runSettings || await window.api.settings.load();

      // Ghi lần dịch dang dở vào Lịch sử. Trước đây huỷ giữa chừng là không có
      // dấu vết nào trong Lịch sử: phần đã dịch nằm trong checkpoint nên không
      // mất, nhưng người dùng không nhìn thấy và không xuất file được.
      // Chỉ tính các trang trong lần chọn này, và chỉ trang dịch xong mới là
      // "có kết quả" (bản ghi lỗi không đáng một mục Lịch sử).
      const selectedSet = runSelectedPages ? new Set(runSelectedPages) : null;
      // Gộp trang trên đĩa với trang dịch xong còn trong bộ nhớ: ghi checkpoint
      // hỏng thì trang đó vẫn có ở đây, không biến mất khỏi bản xuất.
      const byPage = new Map();
      for (const r of await loadCheckpoint(currentRunId)) byPage.set(r.page, r);
      for (const [page, r] of runDoneResults) byPage.set(page, r);
      const savedPages = [...byPage.values()]
        .filter(r => !selectedSet || selectedSet.has(r.page));
      savedPages.sort((a, b) => a.page - b.page);
      // Đếm từ chính danh sách sẽ lưu, để "x trang" khớp với nội dung Lịch sử.
      const successCount = savedPages.filter(r => !r.error && !r.skipped).length;
      const hasPartialResult = successCount > 0;
      // Chạy tiếp rồi Huỷ trước khi dịch thêm trang nào: chỉ có trang của lần
      // trước (đã có mục Lịch sử riêng), không tạo thêm một mục trùng.
      const hasNewPages = successCount > resumedPageCount;

      if (hasPartialResult) {
        currentPageResults = savedPages;
        lastFullMarkdown = buildFullMarkdown(savedPages);
        lastPageNumbers = collectPageNumbers(savedPages);
        lastInputPath = runFilePath || PDFRenderer.getCurrentFilePath();
        lastOutputPath = null;
      }

      if (hasNewPages) {
        try {
          currentHistoryId = await window.api.history.add({
            inputFile: lastInputPath,
            inputType: (lastInputPath || '').split('.').pop().toLowerCase(),
            pageCount: total,
            pagesProcessed: successCount,
            pagesDelta: Math.max(0, successCount - resumedPageCount),
            sourceLang: settings.sourceLanguage || 'auto',
            targetLang: settings.translateLanguage,
            translateMode: resolveTranslateMode(settings),
            model: ProviderUtils.resolveProviderModel(settings),
            totalTokens: totalInputTokens + totalOutputTokens,
            costUSD: totalCostUSD,
            elapsedMs: startTime ? (Date.now() - startTime) : 0,
            outputPath: '',
            success: false,
            status: 'cancelled',
            runId: currentRunId,
            markdownContent: HistoryFormat.encode(savedPages),
            pageNumbers: lastPageNumbers
          });

          // Đánh dấu đã ghi, để lần mở app sau không tạo thêm một mục trùng.
          await window.api.checkpoint.saveMeta(currentRunId, { historySavedAt: Date.now() });
        } catch (err) {
          console.error('Không thể lưu lịch sử lần dịch đã huỷ:', err);
        }
      }
      runAccountingPending = false;

      // Thống kê: history:add đã cộng token và chi phí vào thống kê rồi, nên
      // chỉ tự cộng khi không lưu được mục lịch sử nào.
      if (!currentHistoryId && totalInputTokens + totalOutputTokens > 0) {
        try {
          await window.api.stats.add({
            inputFile: runFilePath || lastInputPath || PDFRenderer.getCurrentFilePath(),
            runId: currentRunId,
            status: 'cancelled',
            pageCount: total,
            pagesProcessed: Math.max(0, successCount - resumedPageCount),
            sourceLang: settings.sourceLanguage || 'auto',
            targetLang: settings.translateLanguage,
            model: ProviderUtils.resolveProviderModel(settings),
            totalTokens: totalInputTokens + totalOutputTokens,
            costUSD: totalCostUSD,
            success: false
          });
        } catch (err) {
          console.error('Không thể lưu thống kê khi hủy:', err);
        }
      }

      const elapsed = startTime ? (Date.now() - startTime) : 0;

      updateProgress(1.0, 'Đang huỷ tiến trình...');

      // Setup complete screen for Cancelled state
      document.getElementById('stat-pages').textContent = `${successCount}/${total}`;
      document.getElementById('stat-time').textContent = UIManager.formatTime(elapsed);
      
      const successValEl = document.getElementById('stat-success');
      if (successValEl) {
        successValEl.textContent = 'Đã hủy';
        successValEl.classList.remove('text-success', 'text-warning');
        successValEl.classList.add('text-danger');
      }

      const costEl = document.getElementById('stat-cost');
      if (costEl) {
        costEl.textContent = `$${totalCostUSD.toFixed(4)}`;
      }

      const iconContainer = document.getElementById('complete-icon-container');
      if (iconContainer) {
        iconContainer.className = 'cancel-icon-wrapper mb-md';
        iconContainer.innerHTML = `
          <svg class="cancel-checkmark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52">
            <circle class="cancel-checkmark-circle" cx="26" cy="26" r="25" fill="none"/>
            <path class="cancel-checkmark-x" fill="none" d="M16 16 L36 36 M36 16 L16 36"/>
          </svg>
        `;
      }

      const completeTitle = document.getElementById('complete-title');
      if (completeTitle) {
        completeTitle.innerHTML = `<span style="font-style: italic; color: var(--danger);">Dịch thuật</span> đã huỷ.`;
      }

      const completeSubtitle = document.getElementById('complete-subtitle');
      if (completeSubtitle) {
        // Chỉ nói "đã lưu vào Lịch sử" khi lưu thật sự thành công.
        completeSubtitle.textContent = hasPartialResult && currentHistoryId
          ? `Đã huỷ tiến trình. ${successCount} trang dịch xong được lưu vào Lịch sử và đánh dấu chưa hoàn tất — xem lại hoặc xuất file ngay tại đây. Mở lại tài liệu này sẽ có lựa chọn "Chạy tiếp".`
          : hasPartialResult && !hasNewPages
          ? 'Đã huỷ tiến trình trước khi dịch thêm trang mới. Các trang của lần trước vẫn còn — xem lại hoặc xuất file ngay tại đây, hoặc mở lại tài liệu để "Chạy tiếp".'
          : hasPartialResult
          ? `Đã huỷ tiến trình. ${successCount} trang dịch xong nhưng KHÔNG lưu được vào Lịch sử — hãy lưu file Word ngay tại đây. Mở lại tài liệu này sẽ có lựa chọn "Chạy tiếp".`
          : 'Đã huỷ tiến trình. Chưa có trang nào dịch xong nên không lưu gì vào Lịch sử. Số token và chi phí đã sử dụng vẫn được tính vào bảng thống kê.';
      }

      const btnSaveDocx = document.getElementById('btn-save-docx');
      const btnOpenDocx = document.getElementById('btn-open-docx');
      const btnExportMarkdown = document.getElementById('btn-export-markdown');
      const btnPreviewTranslation = document.getElementById('btn-preview-translation');
      const btnOpenFolder = document.getElementById('btn-open-folder');
      const btnConvertAnother = document.getElementById('btn-convert-another');

      // Có trang đã dịch xong thì cho xem lại và xuất ngay, khỏi phải vào Lịch sử.
      const partialDisplay = hasPartialResult ? 'block' : 'none';
      if (btnSaveDocx) btnSaveDocx.style.display = partialDisplay;
      if (btnOpenDocx) btnOpenDocx.style.display = 'none';
      if (btnExportMarkdown) btnExportMarkdown.style.display = partialDisplay;
      if (btnPreviewTranslation) btnPreviewTranslation.style.display = partialDisplay;
      if (btnOpenFolder) btnOpenFolder.style.display = 'none';
      if (btnConvertAnother) btnConvertAnother.style.display = 'block';

      const pulse = document.getElementById('translate-pulse');
      if (pulse) pulse.style.display = 'none';

      UIManager.showView('complete');
      UIManager.toast('Tiến trình dịch thuật đã huỷ!', 'warning');
    } catch (err) {
      console.error('Lỗi khi xử lý huỷ dịch:', err);
      UIManager.showView('preview');
    } finally {
      // Không có lần dịch mới nào bắt đầu được trong lúc này (startConvert bị
      // chặn bởi chính cờ này), nên luôn mở khoá ở đây.
      cancelFinalizing = false;
    }
  }

  /**
   * Có lần dịch đang chạy hoặc đang khởi động (chưa huỷ, chưa xong hẳn), kể
   * cả khi đã bấm Huỷ mà phần tổng kết (ghi Lịch sử, Thống kê) chưa xong.
   */
  function isRunning() {
    return cancelFinalizing
      || (runActive && !(abortController && abortController.signal.aborted));
  }

  function cancel() {
    if (abortController && !abortController.signal.aborted) {
      cancelFinalizing = true;
      // Phản hồi ngay: chờ các trang đang chạy dừng hẳn có thể mất vài giây.
      const labelHuge = document.getElementById('progress-label-huge');
      if (labelHuge) labelHuge.textContent = 'Đang huỷ tiến trình...';
      const cancelBtn = document.getElementById('btn-cancel-convert');
      if (cancelBtn) cancelBtn.disabled = true;
      abortController.abort();
      // Abort all in-flight AI requests in main process
      window.api.ai.abortAll();
      // Gỡ listener chunk ngay. Listener usage:stats thì giữ lại tới khi vòng
      // chạy kết thúc (startConvert tự gỡ trong finally) để token của các yêu
      // cầu vừa xong kịp được cộng vào trước khi tổng kết.
      window.api.removeAllListeners('extract:chunk');
      window.api.removeAllListeners('translate:chunk');
      handleCancellationImmediate(runSeq);
    }
  }
  function togglePause() {
    isPaused = !isPaused;
    const btn = document.getElementById('btn-pause-resume');
    if (btn) btn.textContent = isPaused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
    // Trang đang chạy dở vẫn chạy tới xong; nói rõ để người dùng không tưởng
    // app bị treo.
    const labelHuge = document.getElementById('progress-label-huge');
    if (isPaused && labelHuge) labelHuge.textContent = 'Đã tạm dừng — các trang đang chạy dở sẽ chạy nốt.';
  }



  return {
    startConvert,
    cancel,
    togglePause,
    retryPage,
    recoverUnfinishedRuns,
    saveDocxFile,
    getLastOutputPath: () => lastOutputPath,
    getFullMarkdown: () => lastFullMarkdown,
    getLastInputPath: () => lastInputPath,
    // Lần dịch đang chạy (chưa huỷ, chưa tổng kết): app.js dựa vào đây để
    // chặn mở tài liệu khác giữa chừng.
    isRunning,
    getExportSettings,
    // Xuất .md cần kết quả từng trang (có cặp gốc–dịch) để dựng bảng 2 cột,
    // chuỗi markdown đã ghép không tách ngược ra được nữa.
    getPageResults: () => currentPageResults
  };
})();

/**
 * app.js — Main application entry point
 * Wires together all modules after DOM is ready
 */
window.App = (() => {
  let currentRecentPage = 1;
  // Đang kiểm tra kết nối / khởi động lần dịch: trong lúc này cũng không được
  // mở tài liệu khác (isRunning() của TranslateController chưa bật).
  let startInProgress = false;
  // Khôi phục lần dịch bị đứt chạy nền lúc mở app; bắt đầu dịch phải đợi nó
  // xong, không thì "Chạy tiếp" cùng runId đụng lúc nó đang ghi Lịch sử.
  let recoveryDone = Promise.resolve();
  // Lần kiểm tra kết nối thành công gần nhất: mỗi lần kiểm tra là một yêu cầu
  // thật tới model (tốn token, tốn lượt RPM), không cần gọi lại mỗi lần bấm dịch.
  let lastConnectionOk = { key: null, at: 0 };
  const CONNECTION_OK_TTL_MS = 10 * 60 * 1000;

  /** Nạp lại danh sách mẫu prompt (người dùng có thể vừa sửa trong Cài đặt). */
  function syncPromptTemplates(settings) {
    const promptSelect = document.getElementById('preview-prompt-template');
    if (!promptSelect || !Array.isArray(settings?.promptTemplates)) return;
    // Tên mẫu prompt do người dùng đặt: escape trước khi đưa vào innerHTML.
    const esc = UIManager.escapeHtml;
    promptSelect.innerHTML = settings.promptTemplates.map(t =>
      `<option value="${esc(t.id)}">${esc(t.name)}</option>`
    ).join('');
    promptSelect.value = settings.activePromptTemplate || 'default';
    if (!promptSelect.value && promptSelect.options.length) promptSelect.selectedIndex = 0;
  }

  async function init() {
    // Window controls — gắn TRƯỚC mọi await: thanh tiêu đề tự vẽ, nếu đọc cài
    // đặt / lịch sử lỗi mà nút chưa gắn thì không đóng được cửa sổ.
    document.getElementById('btn-minimize')?.addEventListener('click', () => window.api.window.minimize());
    document.getElementById('btn-maximize')?.addEventListener('click', () => window.api.window.maximize());
    // Đồng bộ nhãn nút với trạng thái thật (nhấp đúp thanh tiêu đề, Win+↑/↓).
    window.api.on('window:state', ({ maximized } = {}) => {
      const btn = document.getElementById('btn-maximize');
      if (btn) btn.title = maximized ? 'Khôi phục' : 'Phóng to';
    });
    document.getElementById('btn-close')?.addEventListener('click', () => window.api.window.close());

    // Load settings
    const settings = await window.api.settings.load();

    // Init auxiliary UIs
    if (window.HistoryUI) await HistoryUI.init();
    if (window.DashboardUI) await DashboardUI.init();

    // Populate prompt templates dropdown
    syncPromptTemplates(settings);

    // Nav items. Nút Lịch sử / Thống kê đã có listener riêng (HistoryUI,
    // DashboardUI tự gắn khi tạo nút) — gắn thêm ở đây là showView hai lần.
    document.querySelectorAll('.nav-item[data-view]:not(#nav-history):not(#nav-dashboard)').forEach(btn => {
      btn.addEventListener('click', async () => {
        let view = btn.dataset.view;
        // Đang dịch mà bấm "Xem trước": quay lại màn hình tiến độ. Sidebar không
        // có mục riêng cho nó, rời đi lúc đang Tạm dừng là mất đường quay lại
        // để Tiếp tục hay Huỷ.
        if (view === 'preview' && TranslateController.isRunning?.()) view = 'convert';
        // Don't navigate to preview/convert/complete via nav if no file loaded
        if ((view === 'preview' || view === 'convert' || view === 'complete') && !PDFRenderer.getCurrentFilePath()) {
          UIManager.toast('Vui lòng chọn file tài liệu trước', 'warning');
          return;
        }
        if (view === 'settings') {
          await SettingsUI.loadAndRender();
        }
        UIManager.showView(view);
      });
    });

    // Liên kết ngoài ở màn Giới thiệu: gắn bằng addEventListener thay cho
    // onclick nội tuyến trong HTML (để sau này siết được CSP).
    document.querySelectorAll('[data-external-url]').forEach(el => {
      const open = () => window.api.shell.openExternal(el.dataset.externalUrl)
        .catch(err => UIManager.toast(`Không mở được liên kết: ${err.message}`, 'error'));
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });

    // Drag & drop on home view
    DragDrop.init(handleFilesSelected);

    // Back button from preview
    document.getElementById('btn-back-home')?.addEventListener('click', () => UIManager.showView('home'));

    // Select all / deselect pages
    document.getElementById('btn-select-all')?.addEventListener('click', () => {
      PDFRenderer.selectAll();
    });
    document.getElementById('btn-deselect-all')?.addEventListener('click', () => {
      PDFRenderer.deselectAll();
    });

    // Zoom controls — PDFRenderer tự giữ mức zoom và tính "Vừa khung" theo
    // kích thước trang và khung xem (trước đây coi hằng số 1.4 là Fit).
    const zoomError = (err) => console.warn('zoom error:', err);
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => {
      PDFRenderer.zoomIn().catch(zoomError);
    });
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => {
      PDFRenderer.zoomOut().catch(zoomError);
    });
    document.getElementById('btn-zoom-fit')?.addEventListener('click', () => {
      PDFRenderer.zoomFit().catch(zoomError);
    });

    // Start convert from preview
    // Khoá trong lúc kiểm tra kết nối / khởi động: bấm đúp (hoặc Ctrl+Enter
    // liên tục) từng mở hai lần dịch chồng nhau và gọi API hai lần.
    const setStartButtonsBusy = (busy) => {
      // Nút chính còn bị khoá khi chưa chọn trang nào (PDFRenderer quản lý).
      const noPages = !PDFRenderer.getSelectedPages().length;
      for (const id of ['btn-start-convert', 'btn-start-convert-header']) {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = busy || (id === 'btn-start-convert' && noPages);
      }
    };
    document.getElementById('btn-start-convert')?.addEventListener('click', async () => {
      if (startInProgress) return;
      if (TranslateController.isRunning?.()) {
        UIManager.toast('Đang có một lần dịch chạy. Hãy đợi xong hoặc bấm Huỷ trước.', 'warning');
        return;
      }
      let filePath = PDFRenderer.getCurrentFilePath();
      let pages = PDFRenderer.getSelectedPages();
      
      if (!filePath) { UIManager.toast('Chưa có file nào', 'warning'); return; }
      if (!pages.length) {
        UIManager.toast('Chưa chọn trang nào', 'warning'); return;
      }
      startInProgress = true;
      // Cho thấy nút đang bận, khỏi tưởng bấm không ăn.
      setStartButtonsBusy(true);
      try {
        await startConvertFromPreview(filePath, pages);
      } finally {
        startInProgress = false;
        setStartButtonsBusy(false);
      }
    });

    async function startConvertFromPreview(filePath, pages) {
      // Update languages and prompt from the preview dropdowns to settings
      const targetLang = document.getElementById('preview-target-lang')?.value || '';
      const sourceLang = document.getElementById('preview-source-lang')?.value || 'auto';
      const promptTemplateId = document.getElementById('preview-prompt-template')?.value || 'default';
      const translateMode = document.getElementById('preview-translate-mode')?.value;

      const settings = await window.api.settings.load();
      settings.translateLanguage = targetLang;
      settings.sourceLanguage = sourceLang;
      settings.activePromptTemplate = promptTemplateId;
      if (['bilingual', 'two-column', 'clean'].includes(translateMode)) {
        settings.translateMode = translateMode;
        // Cờ cũ cho bản trước 1.2.5: "2 cột" cũng là song ngữ.
        settings.bilingual = translateMode !== 'clean';
      }
      
      const template = (settings.promptTemplates || []).find(t => t.id === promptTemplateId);
      if (template) {
        settings.customPrompt = template.prompt;
      }

      await window.api.settings.save(settings);

      // BUG-06 fix: use provider-specific model, not the stale global settings.model
      const providerId = ProviderUtils.getProviderId(settings);
      const providerModel = ProviderUtils.resolveProviderModel(settings);
      // Khoá gồm cả cấu hình của provider (khoá API, endpoint...): đổi cấu
      // hình là kiểm tra lại. Chỉ giữ trong bộ nhớ.
      const connKey = JSON.stringify([providerId, providerModel,
        settings[ProviderUtils.getProviderMeta(settings).configKey] || null]);
      if (lastConnectionOk.key !== connKey || Date.now() - lastConnectionOk.at > CONNECTION_OK_TTL_MS) {
        UIManager.toast('Đang kiểm tra kết nối AI...', 'info');
        try {
          const testRes = await window.api.ai.testConnection({
            provider: providerId,
            model: providerModel,
          });
          if (!testRes.success) {
            lastConnectionOk = { key: null, at: 0 };
            UIManager.toast(`Lỗi AI: ${testRes.message}. Vui lòng kiểm tra Cài đặt!`, 'error');
            return;
          }
          lastConnectionOk = { key: connKey, at: Date.now() };
        } catch (err) {
          UIManager.toast(`Lỗi hệ thống: ${err.message}`, 'error');
          return;
        }
      }

      // Đợi khôi phục lần dịch dang dở (lúc mở app) xong rồi mới bắt đầu.
      await recoveryDone.catch(() => {});

      // Không chờ cả lần dịch: startConvert tự đánh dấu "đang chạy" ngay
      // trước await đầu tiên (isRunning() chặn lần bấm tiếp theo), còn khoá ở
      // đây chỉ cần che giai đoạn kiểm tra kết nối.
      TranslateController.startConvert(filePath, pages)
        .catch(err => UIManager.toast(`Lỗi: ${err.message}`, 'error'));
    }

    // Đổi định dạng ở màn Xem trước là đổi luôn cài đặt (Cài đặt hiện cùng
    // giá trị), không chỉ cho một lần dịch.
    document.getElementById('preview-translate-mode')?.addEventListener('change', async (e) => {
      const mode = e.target.value;
      try {
        await window.api.settings.save({ translateMode: mode, bilingual: mode !== 'clean' });
      } catch (err) {
        UIManager.toast(`Không lưu được định dạng bản dịch: ${err.message}`, 'error');
      }
    });

    // Connect header start button to the main start button
    document.getElementById('btn-start-convert-header')?.addEventListener('click', () => {
      document.getElementById('btn-start-convert')?.click();
    });

    // Convert controls
    document.getElementById('btn-cancel-convert')?.addEventListener('click', () => TranslateController.cancel());
    document.getElementById('btn-pause-resume')?.addEventListener('click', () => TranslateController.togglePause());

    // Complete screen buttons
    document.getElementById('btn-save-docx')?.addEventListener('click', () => {
      TranslateController.saveDocxFile();
    });

    document.getElementById('btn-preview-translation')?.addEventListener('click', () => {
      const mdContent = TranslateController.getFullMarkdown();
      if (!mdContent) {
        UIManager.toast('Không có nội dung để xem trước', 'error');
        return;
      }
      
      const modal = document.getElementById('preview-modal');
      const content = document.getElementById('preview-modal-content');
      const footer = modal?.querySelector('.modal-footer');
      const closeBtn = document.getElementById('btn-close-preview-modal');
      
      if (modal && content) {
        content.textContent = mdContent;
        if (footer) footer.style.display = 'none';
        modal.style.display = 'flex';
        
        const onClose = () => {
          modal.style.display = 'none';
          if (footer) footer.style.display = 'flex';
          closeBtn?.removeEventListener('click', onClose);
        };
        closeBtn?.addEventListener('click', onClose);
      }
    });

    document.getElementById('btn-open-docx')?.addEventListener('click', () => {
      const p = TranslateController.getLastOutputPath();
      if (!p) { UIManager.toast('Hãy lưu file Word (.docx) trước.', 'warning'); return; }
      window.api.shell.openPath(p)
        .catch(err => UIManager.toast(`Không mở được file: ${err.message}`, 'error'));
    });
    
    document.getElementById('btn-export-markdown')?.addEventListener('click', async () => {
      // Chế độ và ngôn ngữ của LẦN DỊCH, không phải cài đặt hiện tại (có thể
      // đã đổi sau khi dịch xong).
      const settings = TranslateController.getExportSettings
        ? await TranslateController.getExportSettings()
        : await window.api.settings.load();
      // Chế độ 2 cột: xuất ra bảng Markdown 2 cột cho khớp với file Word, dán
      // thẳng vào Excel hay Sheets vẫn ra hai cột.
      let mdContent;
      if (settings.translateMode === 'two-column') {
        mdContent = window.MarkdownTwoColumnExport.build(
          TranslateController.getPageResults(), settings.translateLanguage);
      }
      if (!mdContent) mdContent = TranslateController.getFullMarkdown();
      if (!mdContent) {
        UIManager.toast('Không có nội dung Markdown để xuất', 'error');
        return;
      }
      
      const inputPath = TranslateController.getLastInputPath();
      const baseName = inputPath ? inputPath.split(/[\\/]/).pop().replace(/\.[^/.]+$/, '.md') : 'bản_dịch.md';
      
      const savePath = await window.api.dialog.saveFile(baseName);
      if (!savePath) return; // User canceled
      
      try {
        await window.api.fs.writeFile(savePath, mdContent);
        UIManager.toast('Xuất Markdown thành công!', 'success');
        window.api.shell.showInFolder(savePath).catch(() => { /* đã ghi xong, mở thư mục hỏng thì thôi */ });
      } catch (err) {
        UIManager.toast(`Lỗi khi xuất Markdown: ${err.message}`, 'error');
      }
    });

    document.getElementById('btn-open-folder')?.addEventListener('click', () => {
      const p = TranslateController.getLastOutputPath();
      if (!p) { UIManager.toast('Hãy lưu file Word (.docx) trước.', 'warning'); return; }
      window.api.shell.showInFolder(p)
        .catch(err => UIManager.toast(`Không mở được thư mục: ${err.message}`, 'error'));
    });
    document.getElementById('btn-convert-another')?.addEventListener('click', () => {
      UIManager.showView('home');
      // "Dịch tài liệu khác": đóng hẳn PDF vừa dịch (worker PDF.js, bộ nhớ tài
      // liệu, canvas) thay vì giữ nó tới lúc mở file mới. Kết quả dịch vẫn còn
      // trong TranslateController và Lịch sử.
      if (!TranslateController.isRunning?.()) {
        PDFRenderer.unload().catch(err => console.warn('Không đóng được PDF:', err));
      }
    });
    document.getElementById('btn-clear-recent')?.addEventListener('click', async () => {
      await window.api.settings.set('recentFiles', []);
      currentRecentPage = 1;
      loadRecentFiles();
      UIManager.toast('Đã xóa lịch sử file gần đây', 'success');
    });

    document.getElementById('btn-recent-prev')?.addEventListener('click', () => {
      if (currentRecentPage > 1) {
        currentRecentPage--;
        loadRecentFiles();
      }
    });

    document.getElementById('btn-recent-next')?.addEventListener('click', () => {
      currentRecentPage++;
      loadRecentFiles();
    });

    // Settings UI
    SettingsUI.init();

    // Load recent files
    loadRecentFiles();

    // Số hiệu phiên bản ở màn hình Giới thiệu, lấy từ package.json lúc chạy.
    showAppVersion();

    // Lần dịch bị đứt vì app tắt giữa chừng: ghi phần đã dịch vào Lịch sử.
    // Dọn checkpoint cũ phải chạy SAU khi khôi phục, không thì một lần dịch bỏ
    // dở 8 ngày trước bị xoá trước khi kịp vào Lịch sử.
    // Chỉ dọn khi khôi phục KHÔNG có lần nào hỏng: dọn sau một lần khôi phục
    // hỏng là xoá mất checkpoint chưa từng vào Lịch sử. Để lần khởi động sau
    // thử lại.
    recoveryDone = TranslateController.recoverUnfinishedRuns()
      .then(res => {
        if (res && res.failed > 0) {
          console.warn(`Còn ${res.failed} lần dịch dang dở chưa khôi phục được — tạm không dọn checkpoint.`);
          return;
        }
        return window.api?.checkpoint?.prune?.(7);
      })
      .catch(err => console.error('Lỗi khôi phục lần dịch dang dở:', err));

    // Update provider badge in sidebar
    await updateProviderBadge();

    // Listen for files from main process menu
    window.api.on('files:selected', (paths) => handleFilesSelected(paths));
    // Menu Help → "Về ứng dụng" gửi nav:about; trước đây không ai nghe.
    window.api.on('nav:about', () => UIManager.showView('about'));

    // ── Keyboard Shortcuts ──────────────────────────────────────
    document.addEventListener('keydown', (e) => {
      // Don't trigger shortcuts when typing in inputs/textareas
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      // Đang mở hộp thoại xem trước: phím tắt của màn hình bên dưới không chạy.
      const modalOpen = [...document.querySelectorAll('.modal-overlay')]
        .some(m => m.style.display && m.style.display !== 'none');
      if (modalOpen) return;

      const activeView = document.querySelector('.view.active')?.id;
      const key = (e.key || '').toLowerCase();

      // Ctrl+O — Open file (global). Cmd trên macOS; Caps Lock cho ra 'O'.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === 'o') {
        e.preventDefault();
        document.getElementById('btn-browse')?.click();
      }
      // Ctrl+Enter — Start translation (preview view)
      if (e.ctrlKey && e.key === 'Enter' && activeView === 'view-preview') {
        e.preventDefault();
        document.getElementById('btn-start-convert')?.click();
      }
      // Escape — Cancel conversion (convert view)
      if (e.key === 'Escape' && activeView === 'view-convert') {
        e.preventDefault();
        TranslateController.cancel();
      }
      // Space — Pause/Resume (convert view)
      // Đang đứng trên một nút thì Space là bấm nút đó (ví dụ Huỷ), không phải
      // Tạm dừng.
      if (e.key === ' ' && activeView === 'view-convert' && tag !== 'BUTTON') {
        e.preventDefault();
        TranslateController.togglePause();
      }
    });
  }



  /** Ô "Định dạng bản dịch" ở màn Xem trước hiện đúng chế độ đã lưu. */
  function syncPreviewTranslateMode(settings) {
    const el = document.getElementById('preview-translate-mode');
    if (!el || !settings) return;
    el.value = settings.translateMode || (settings.bilingual !== false ? 'bilingual' : 'clean');
    if (!el.value) el.value = 'bilingual';
  }

  async function updateProviderBadge() {
    const s = await window.api.settings.load();
    const meta = ProviderUtils.getProviderMeta(s);
    const modelName = ProviderUtils.resolveProviderModel(s);
    const displayText = modelName ? `${meta.label} · ${modelName}` : meta.label;

    // Update titlebar badge
    const titleDot = document.getElementById('titlebar-provider-dot');
    const titleName = document.getElementById('titlebar-provider-name');
    if (titleDot) titleDot.style.background = meta.color;
    if (titleName) {
      titleName.textContent = displayText;
      titleName.style.color = meta.color;
    }

    // Update convert view info
    const convertInfo = document.getElementById('convert-provider-info');
    if (convertInfo) convertInfo.textContent = `AI: ${displayText}`;
  }

  async function handleFilesSelected(paths) {
    if (!paths?.length) return;

    if (paths.length > 1) {
      UIManager.toast('Chỉ hỗ trợ một file mỗi lần. Đang mở file đầu tiên.', 'info');
      paths = [paths[0]];
    }

    const filePath = paths[0];
    // Cùng cách kiểm tra với drag-drop.js: phải có đuôi ".pdf", không chỉ
    // kết thúc bằng chữ "pdf".
    const isPdf = typeof filePath === 'string' && filePath.toLowerCase().endsWith('.pdf');

    // Đang dịch thì không mở tài liệu khác: lần dịch kết xuất từng trang từ
    // tài liệu đang mở, đổi giữa chừng là dịch trang của file khác mà ghi vào
    // lịch sử của file cũ.
    if (startInProgress || window.TranslateController?.isRunning?.()) {
      UIManager.toast('Đang dịch tài liệu — hãy đợi xong hoặc bấm Huỷ trước khi mở file khác.', 'warning');
      return;
    }

    if (isPdf) {
      UIManager.toast('Đang tải PDF...', 'info');
      try {
        const { pageCount, fileSize } = await PDFRenderer.loadFile(filePath);
        document.getElementById('preview-filename').textContent = filePath.split(/[\\/]/).pop();

        // Chỉ ghi vào "File gần đây" khi mở được thật. Ghi trước thì file hỏng,
        // không phải PDF hay bị chặn quyền vẫn nằm đầu danh sách.
        const recentList = await window.api.settings.get('recentFiles') || [];
        await window.api.settings.set('recentFiles',
          [filePath, ...recentList.filter(f => f !== filePath)].slice(0, 50)
        );
        currentRecentPage = 1;
        loadRecentFiles();

        document.getElementById('preview-meta').textContent = `${pageCount} trang · ${UIManager.formatSize(fileSize)}`;
        
        const settings = await window.api.settings.load();
        syncPromptTemplates(settings);
        const previewLangDropdown = document.getElementById('preview-target-lang');
        if (previewLangDropdown) {
          const desiredLang = settings.translateLanguage !== undefined ? settings.translateLanguage : 'Tiếng Việt';
          previewLangDropdown.value = desiredLang;
          // Giá trị lạ không có trong danh sách thì ô chọn bị trắng: về mặc định.
          if (previewLangDropdown.value !== desiredLang) previewLangDropdown.value = 'Tiếng Việt';
        }
        syncPreviewTranslateMode(settings);
        // Khôi phục cả ngôn ngữ nguồn, không thì lần dịch sau lặng lẽ quay về
        // "auto" dù lần trước người dùng đã chọn cụ thể.
        const previewSourceDropdown = document.getElementById('preview-source-lang');
        if (previewSourceDropdown && settings.sourceLanguage) {
          previewSourceDropdown.value = settings.sourceLanguage;
          if (previewSourceDropdown.value !== settings.sourceLanguage) previewSourceDropdown.value = 'auto';
        }

        // Restore canvas and thumbnails
        const mockViewer = document.getElementById('pdf-mock-viewer');
        if (mockViewer) mockViewer.style.display = 'none';
        const canvas = document.getElementById('pdf-main-canvas');
        if (canvas) canvas.style.display = 'block';
        const zoomControls = document.getElementById('pdf-zoom-controls');
        if (zoomControls) zoomControls.style.display = 'flex';
        const thumbPanel = document.getElementById('thumbnail-panel');
        if (thumbPanel) thumbPanel.style.display = 'flex';
        
        UIManager.showView('preview');
      } catch (err) {
        UIManager.toast(`Không thể tải PDF: ${err.message}`, 'error');
      }
    } else {
      UIManager.toast('Định dạng không được hỗ trợ', 'error');
    }
  }

  /**
   * Hiện số hiệu phiên bản thật của bản đang chạy.
   *
   * Hỏng thì để trống hẳn, không ghi số cũ: thà không biết phiên bản còn hơn
   * tin vào một con số sai khi đi báo lỗi.
   */
  async function showAppVersion() {
    const el = document.getElementById('app-version-badge');
    if (!el) return;
    try {
      const version = await window.api?.app?.getVersion();
      el.textContent = version ? `Phiên bản ${version}` : '';
    } catch {
      el.textContent = '';
    }
  }

  async function loadRecentFiles() {
    const recent = await window.api.settings.get('recentFiles') || [];
    const recentList = document.getElementById('recent-list');
    const paginationEl = document.getElementById('recent-pagination');
    const pageInfoEl = document.getElementById('recent-page-info');
    
    if (!recentList) return;

    if (!recent.length) {
      recentList.innerHTML = `<p class="text-muted text-sm text-center" style="padding:var(--space-lg)" data-i18n="home.no_recent">Chưa có file nào</p>`;
      if (paginationEl) paginationEl.style.display = 'none';
      return;
    }

    const pageSize = 5;
    const totalPages = Math.ceil(recent.length / pageSize);
    if (currentRecentPage > totalPages) currentRecentPage = totalPages;
    if (currentRecentPage < 1) currentRecentPage = 1;

    // Show/hide pagination
    if (paginationEl) {
      if (totalPages > 1) {
        paginationEl.style.display = 'flex';
        if (pageInfoEl) pageInfoEl.textContent = `Trang ${currentRecentPage} / ${totalPages}`;
        
        const prevBtn = document.getElementById('btn-recent-prev');
        const nextBtn = document.getElementById('btn-recent-next');
        if (prevBtn) prevBtn.disabled = currentRecentPage === 1;
        if (nextBtn) nextBtn.disabled = currentRecentPage === totalPages;
      } else {
        paginationEl.style.display = 'none';
      }
    }

    recentList.innerHTML = '';
    const startIndex = (currentRecentPage - 1) * pageSize;
    const paginatedItems = recent.slice(startIndex, startIndex + pageSize);

    paginatedItems.forEach(f => {
      const item = document.createElement('div');
      item.className = 'recent-item';
      item.onclick = () => App.openRecent(f);
      // Dùng được bằng bàn phím (Tab rồi Enter/Space), và rê chuột thấy đủ
      // đường dẫn khi bị cắt.
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.title = f;
      item.onkeydown = (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          App.openRecent(f);
        }
      };
      
      const icon = document.createElement('div');
      icon.className = 'recent-item-icon';
      icon.textContent = '📄';
      
      const info = document.createElement('div');
      info.className = 'recent-item-info';
      
      const name = document.createElement('div');
      name.className = 'recent-item-name';
      name.textContent = f.split(/[\\/]/).pop();
      
      const path = document.createElement('div');
      path.className = 'recent-item-path';
      path.textContent = f;
      
      info.appendChild(name);
      info.appendChild(path);
      item.appendChild(icon);
      item.appendChild(info);
      recentList.appendChild(item);
    });
  }

  function openRecent(filePath) {
    handleFilesSelected([filePath]);
  }

  // Start app when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return { handleFilesSelected, openRecent, updateProviderBadge, syncPreviewTranslateMode };
})();

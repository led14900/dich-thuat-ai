/**
 * pdf-renderer.js — PDF rendering using pdfjs-dist in renderer process
 * FIXED: Proper pdfjs-dist loading for Electron (no ES module issues)
 */
window.PDFRenderer = (() => {
  let pdfjsLib = null;
  let currentPDF = null;
  let currentFilePath = null;
  const selectedPages = new Set();
  let totalPages = 0;
  let currentPageNum = 1;
  let thumbnailObserver = null;
  // Giữ cả loadingTask, không chỉ proxy: chỉ loadingTask.destroy() mới thật sự
  // giải phóng worker và bộ nhớ của tài liệu cũ.
  let currentLoadingTask = null;
  // Đường dẫn cmaps của PDF.js. Không gắn vào pdfjsLib được: đó là module
  // namespace (không mở rộng được), phép gán trước đây bị bỏ qua âm thầm.
  let cMapUrl = null;
  // Font chuẩn (Symbol, ZapfDingbats, Times...) cho PDF không nhúng font:
  // thiếu thì PDF.js thay glyph sai và ảnh gửi OCR sai ký hiệu.
  let standardFontDataUrl = null;
  // Mỗi lần loadFile tăng số này; kết quả của lần tải cũ về muộn sẽ bị bỏ.
  let loadGeneration = 0;
  // Zoom của khung xem: 'fit' = vừa bề ngang khung (tính từ kích thước trang
  // và khung, không phải hằng số 1.4 như trước), hoặc một hệ số cố định do
  // người dùng phóng to/thu nhỏ. Giữ ở đây để bấm thumbnail không đổi mức zoom.
  let zoomMode = 'fit';
  let manualScale = 1;
  let lastFitScale = 1;
  const ZOOM_STEP = 1.25;
  const MIN_SCALE = 0.25;
  const MAX_SCALE = 6;
  // Trần số điểm ảnh của canvas khung xem (~64 MB RGBA). Phóng to quá mức này
  // thì vẫn hiển thị đúng kích thước, chỉ giảm độ nét thay vì cấp phát hàng
  // trăm MB cho một trang.
  const MAX_MAIN_PIXELS = 16 * 1024 * 1024;
  // Thumbnail ra khỏi vùng này (tính cả phía trên/dưới) thì trả bitmap; trong
  // vùng thì vẽ. Chỉ giữ canvas quanh vùng nhìn thấy, không giữ cả 2500 trang.
  const THUMB_KEEP_MARGIN = '800px 0px';

  // Cạnh dài tối đa của ảnh gửi cho AI, khớp với BaseProvider.MAX_IMAGE_EDGE.
  // Render thẳng ở mức này thay vì render 300–600 DPI rồi mới thu nhỏ: A4 ở
  // 300 DPI là canvas RGBA ~35 MB, ở 600 DPI là ~139 MB. Với 5 trang song song
  // thì riêng canvas đã gần 700 MB — rồi tất cả bị vứt đi sau khi thu nhỏ.
  const OCR_MAX_EDGE = 2000;

  async function loadPdfJs() {
    if (pdfjsLib) return pdfjsLib;

    // pdfjs-dist v4 is ESM. We serve it via our custom 'localfile:' Electron protocol
    // (registered in main.js) which is allowed even with webSecurity:true.
    // This avoids having to set webSecurity:false in BrowserWindow.
    try {
      // Build path relative to project root using our custom protocol
      // window.location.href = file:///E:/Claude/Code/dich-thuat-ai/renderer/index.html
      const rendererDir = window.location.href.substring(0, window.location.href.lastIndexOf('/') + 1);
      const rootDir = rendererDir.replace(/renderer\/$/, '').replace(/renderer\\$/, '');

      // Convert file:// URL to localfile:// path for our custom protocol
      // file:///E:/Claude/Code/... => localfile:///E:/Claude/Code/...
      const rootPath = new URL(rootDir).pathname.replace(/^\//, ''); // 'E:/Claude/Code/dich-thuat-ai/'
      const pdfPath = `localfile:///${rootPath}node_modules/pdfjs-dist/build/pdf.min.mjs`;
      const workerPath = `localfile:///${rootPath}node_modules/pdfjs-dist/build/pdf.worker.min.mjs`;
      const cMapPath = `localfile:///${rootPath}node_modules/pdfjs-dist/cmaps/`;
      const standardFontsPath = `localfile:///${rootPath}node_modules/pdfjs-dist/standard_fonts/`;

      // Dynamic import of ESM module via localfile: protocol
      const pdfMod = await import(pdfPath);
      pdfjsLib = pdfMod;

      // Set worker source
      if (pdfjsLib.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerPath;
      }

      // Store cMapUrl for later use in getDocument()
      cMapUrl = cMapPath;
      standardFontDataUrl = standardFontsPath;
    } catch (err) {
      throw new Error(`Không thể tải PDF.js. Hãy chạy: npm install\n${err.message}`);
    }

    return pdfjsLib;
  }


  /**
   * Load a PDF file and show thumbnails in preview
   * @param {string} filePath
   * @returns {{ pageCount, fileSize }}
   */
  async function loadFile(filePath) {
    const myGeneration = ++loadGeneration;
    // Sau MỖI await phải kiểm tra còn là lần tải mới nhất không: lần tải cũ
    // thức dậy muộn sẽ xoá trạng thái (đường dẫn, trang chọn, thumbnail) của
    // tài liệu mới.
    const ensureLatest = () => {
      if (myGeneration !== loadGeneration) throw new Error('Đã mở tài liệu khác');
    };
    // Mở file thứ hai mà không huỷ file thứ nhất thì worker, font và ảnh của
    // tài liệu cũ nằm lại cho tới khi đóng app.
    await destroyCurrentDocument();
    ensureLatest();
    // Chưa gán currentFilePath cho tới khi tải xong: đọc lỗi giữa chừng mà
    // đường dẫn mới đã được ghi thì app tưởng đang mở file đó.
    currentFilePath = null;
    totalPages = 0;
    selectedPages.clear();
    const panel = document.getElementById('thumbnail-panel');
    if (panel) panel.innerHTML = '';

    const lib = await loadPdfJs();
    ensureLatest();

    // Read file via IPC (main process has fs access)
    const fileBuffer = await window.api.fs.readFile(filePath);
    if (myGeneration !== loadGeneration) throw new Error('Đã mở tài liệu khác');

    // Convert to Uint8Array — handle ArrayBuffer or Buffer
    let uint8;
    if (fileBuffer instanceof ArrayBuffer) {
      uint8 = new Uint8Array(fileBuffer);
    } else if (fileBuffer?.buffer instanceof ArrayBuffer) {
      uint8 = new Uint8Array(fileBuffer.buffer, fileBuffer.byteOffset, fileBuffer.byteLength);
    } else {
      // Node Buffer returned as plain object via IPC — reconstruct
      const arr = Object.values(fileBuffer);
      uint8 = new Uint8Array(arr);
    }

    // Load PDF document
    const loadingTask = lib.getDocument({
      data: uint8,
      cMapUrl: cMapUrl || '../node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: standardFontDataUrl || '../node_modules/pdfjs-dist/standard_fonts/',
      // CSP của renderer không cho eval (new Function): báo trước cho PDF.js
      // dùng đường vẽ font không cần eval, khỏi thử rồi bị chặn.
      isEvalSupported: false,
    });

    currentLoadingTask = loadingTask;
    let pdf;
    try {
      pdf = await loadingTask.promise;
    } catch (err) {
      // PDF hỏng / có mật khẩu: giải phóng worker của lượt tải này.
      if (currentLoadingTask === loadingTask) currentLoadingTask = null;
      try { await loadingTask.destroy(); } catch { /* bỏ qua */ }
      throw err;
    }
    if (myGeneration !== loadGeneration) {
      // Một lần loadFile mới hơn đã bắt đầu: bỏ tài liệu này.
      try { await loadingTask.destroy(); } catch { /* bỏ qua */ }
      throw new Error('Đã mở tài liệu khác');
    }
    currentPDF = pdf;
    currentFilePath = filePath;
    totalPages = currentPDF.numPages;

    // Select all pages by default
    for (let i = 1; i <= totalPages; i++) selectedPages.add(i);

    // Số trang giữ ở biến cục bộ: totalPages toàn cục có thể đã là của tài
    // liệu khác khi hàm này trả về.
    const pageCount = totalPages;
    await renderThumbnails();
    ensureLatest();
    await renderMainPage(1);
    ensureLatest();

    const stat = await window.api.fs.stat(filePath);
    ensureLatest();
    return { pageCount, fileSize: stat?.size || 0 };
  }

  async function renderThumbnails() {
    const panel = document.getElementById('thumbnail-panel');
    if (!panel) return;
    panel.innerHTML = '';
    
    if (thumbnailObserver) {
      thumbnailObserver.disconnect();
    }
    
    thumbnailObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        const item = entry.target;
        const pageNum = parseInt(item.dataset.page);
        const canvas = item.querySelector('canvas');
        if (!canvas) return;

        if (entry.isIntersecting) {
          if (canvas.dataset.rendered) return;
          canvas.dataset.rendered = 'true';
          // Không cache data URL: mỗi lần trang quay lại vùng nhìn thấy thì vẽ
          // lại từ PDF (vài chục ms ở tỉ lệ 0,25), rẻ hơn giữ ảnh của mọi trang.
          renderPageToCanvas(pageNum, canvas, 0.25)
            .then(() => {
              if (canvas.width && canvas.height) {
                canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
              }
            })
            .catch(() => {
              const ctx = canvas.getContext('2d');
              canvas.width = 120; canvas.height = 160;
              ctx.fillStyle = '#1b1813';
              ctx.fillRect(0, 0, 120, 160);
              ctx.fillStyle = '#6f675a';
              ctx.font = '11px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(`Tr. ${pageNum}`, 60, 85);
            });
        } else if (canvas.dataset.rendered) {
          // Trang đã cuộn ra xa: trả bitmap (đặt kích thước về 0) và cho phép
          // vẽ lại khi quay lại. Trước đây mọi canvas đã vẽ giữ bitmap tới khi
          // đổi tài liệu — cuộn qua 2500 trang là ~300 MB RGBA.
          releaseCanvas(canvas);
        }
      });
    }, { root: panel, rootMargin: THUMB_KEEP_MARGIN });

    // Create DOM elements — gom vào một fragment rồi chèn một lần, không
    // chèn từng mục vào DOM đang hiển thị (hàng nghìn trang).
    const fragment = document.createDocumentFragment();
    const items = [];
    for (let i = 1; i <= totalPages; i++) {
      const item = document.createElement('div');
      // Trang 1 được hiển thị ngay khi mở file: đánh dấu đang xem.
      item.className = `thumbnail-item${selectedPages.has(i) ? ' selected' : ''}${i === 1 ? ' active' : ''}`;
      item.dataset.page = i;

      const canvas = document.createElement('canvas');
      canvas.id = `thumb-canvas-${i}`;
      const label = document.createElement('div');
      label.className = 'thumbnail-label';
      label.textContent = `Trang ${i}`;

      const checkbox = document.createElement('div');
      checkbox.className = 'thumbnail-checkbox';
      checkbox.title = 'Chọn / bỏ chọn trang này để dịch';

      item.appendChild(canvas);
      item.appendChild(label);
      item.appendChild(checkbox);
      fragment.appendChild(item);
      items.push(item);

      const pageIdx = i; // Capture for closure
      item.addEventListener('click', (e) => {
        // Bấm vào trang chỉ để XEM; chọn/bỏ chọn bằng ô đánh dấu (hoặc giữ
        // Ctrl/Cmd khi bấm). Trước đây bấm xem trang là bỏ luôn trang đó khỏi
        // bản dịch mà người dùng không để ý.
        if (e.target.closest('.thumbnail-checkbox') || e.ctrlKey || e.metaKey) {
          togglePage(pageIdx);
        }
        currentPageNum = pageIdx;
        renderMainPage(pageIdx);
        // Chỉ bỏ active ở mục đang active, không quét cả 2500 mục mỗi lần bấm.
        panel.querySelector('.thumbnail-item.active')?.classList.remove('active');
        item.classList.add('active');
      });

    }
    panel.appendChild(fragment);
    for (const item of items) thumbnailObserver.observe(item);

    updateSelectionUI();
  }

  /** Trả bộ nhớ bitmap của canvas; huỷ lượt vẽ dở để nó không vẽ lại lên. */
  function releaseCanvas(canvas) {
    canvas._renderSeq = (canvas._renderSeq || 0) + 1;
    if (canvas._renderTask) {
      try { canvas._renderTask.cancel(); } catch { /* bỏ qua */ }
      canvas._renderTask = null;
    }
    canvas.width = 0;
    canvas.height = 0;
    delete canvas.dataset.rendered;
  }

  /** Hệ số để trang vừa bề ngang khung xem (trừ padding). */
  async function computeFitScale(pageNum) {
    const viewer = document.getElementById('pdf-main-viewer');
    if (!currentPDF || !viewer) return lastFitScale;
    const page = await currentPDF.getPage(pageNum);
    const base = page.getViewport({ scale: 1 });
    const cs = getComputedStyle(viewer);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const avail = viewer.clientWidth - padX;
    // Khung đang ẩn (chưa chuyển sang màn Xem trước) thì clientWidth = 0: giữ
    // mức vừa khung lần trước, khi khung hiện ra sẽ tính lại.
    if (!(avail > 50) || !(base.width > 0)) return lastFitScale;
    lastFitScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, avail / base.width));
    return lastFitScale;
  }

  async function effectiveScale(pageNum) {
    return zoomMode === 'fit' ? computeFitScale(pageNum) : manualScale;
  }

  async function renderMainPage(pageNum, scale = null) {
    if (!currentPDF) return;
    currentPageNum = pageNum;
    const canvas = document.getElementById('pdf-main-canvas');
    if (!canvas) return;
    try {
      // Tham số scale cũ vẫn nhận được: truyền số là đặt mức zoom cố định.
      if (typeof scale === 'number' && scale > 0) {
        zoomMode = 'manual';
        manualScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
      }
      const s = await effectiveScale(pageNum);
      await renderPageToCanvas(pageNum, canvas, s, { hiDpi: true });
      notifyZoom();
    } catch (err) {
      console.warn('renderMainPage error:', err);
    }
  }

  // ── Zoom ─────────────────────────────────────────────────────────
  function notifyZoom() {
    const el = document.getElementById('zoom-level');
    if (!el) return;
    // 100% = vừa khung, như nhãn trước đây.
    const scale = zoomMode === 'fit' ? lastFitScale : manualScale;
    el.textContent = `${Math.round((scale / lastFitScale) * 100)}%`;
  }

  async function zoomBy(factor) {
    if (!currentPDF) return;
    const from = await effectiveScale(currentPageNum);
    zoomMode = 'manual';
    manualScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, from * factor));
    await renderMainPage(currentPageNum);
  }

  function zoomIn() { return zoomBy(ZOOM_STEP); }
  function zoomOut() { return zoomBy(1 / ZOOM_STEP); }
  function zoomFit() {
    zoomMode = 'fit';
    return renderMainPage(currentPageNum);
  }

  // Đổi kích thước cửa sổ khi đang ở chế độ Vừa khung: tính lại cho vừa.
  let resizeTimer = null;
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (zoomMode !== 'fit' || !currentPDF) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderMainPage(currentPageNum), 150);
    });
    const attach = () => {
      const viewer = document.getElementById('pdf-main-viewer');
      if (viewer) ro.observe(viewer);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
    else attach();
  }

  /**
   * @param {object} [opts]
   * @param {boolean} [opts.hiDpi] vẽ theo devicePixelRatio cho nét trên màn
   *   hình độ phân giải cao, kích thước hiển thị (CSS) vẫn đúng bằng `scale`.
   */
  async function renderPageToCanvas(pageNum, canvas, scale = 1.0, { hiDpi = false } = {}) {
    if (!currentPDF || !canvas) return;
    // Số thứ tự lượt vẽ trên canvas này, cấp TRƯỚC await đầu tiên: chuyển
    // trang/zoom nhanh thì lượt cũ (getPage về muộn) không được vẽ đè hay huỷ
    // lượt mới. Cùng lý do, nhớ tài liệu lúc bắt đầu.
    const seq = (canvas._renderSeq = (canvas._renderSeq || 0) + 1);
    const pdf = currentPDF;
    const stale = () => canvas._renderSeq !== seq || currentPDF !== pdf;
    let page = null;
    try {
      page = await pdf.getPage(pageNum);
      if (stale()) return;
      const cssViewport = page.getViewport({ scale });
      // Zoom hiển thị tách khỏi mật độ điểm ảnh: kích thước CSS theo `scale`,
      // bitmap theo scale × devicePixelRatio (có trần MAX_MAIN_PIXELS).
      let pixelRatio = hiDpi ? Math.max(1, window.devicePixelRatio || 1) : 1;
      const px = cssViewport.width * cssViewport.height * pixelRatio * pixelRatio;
      if (hiDpi && px > MAX_MAIN_PIXELS) pixelRatio *= Math.sqrt(MAX_MAIN_PIXELS / px);
      const viewport = pixelRatio === 1 ? cssViewport : page.getViewport({ scale: scale * pixelRatio });

      // Huỷ và CHỜ lượt render cũ trên cùng canvas dừng hẳn rồi mới đổi kích
      // thước: đổi width/height trước thì PDF.js báo dùng một canvas cho hai
      // lượt render cùng lúc, hoặc để lại trang trắng khi zoom/chuyển trang nhanh.
      while (canvas._renderTask) {
        const prev = canvas._renderTask;
        canvas._renderTask = null;
        try { prev.cancel(); } catch {}
        try { await prev.promise; } catch { /* RenderingCancelledException là bình thường */ }
      }
      if (stale()) return;

      const ctx = canvas.getContext('2d');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      if (hiDpi) {
        canvas.style.width = `${Math.round(cssViewport.width)}px`;
        canvas.style.height = `${Math.round(cssViewport.height)}px`;
      }

      const renderTask = page.render({ canvasContext: ctx, viewport });
      canvas._renderTask = renderTask;
      try {
        await renderTask.promise;
      } finally {
        if (canvas._renderTask === renderTask) canvas._renderTask = null;
      }
    } catch (err) {
      if (err?.name !== 'RenderingCancelledException') throw err;
    } finally {
      // Pixel đã nằm trên canvas (hoặc lượt này bị bỏ) — operator list, font
      // và ảnh của trang không còn cần giữ. Gọi cả khi lỗi/huỷ.
      try { page?.cleanup(); } catch { /* bỏ qua */ }
    }
  }

  /** Đóng tài liệu đang mở và dọn mọi thứ bám theo nó. */
  async function destroyCurrentDocument() {
    if (thumbnailObserver) {
      thumbnailObserver.disconnect();
      thumbnailObserver = null;
    }
    // Trả bitmap của mọi thumbnail và của khung xem ngay, không đợi GC.
    document.querySelectorAll('#thumbnail-panel canvas').forEach(releaseCanvas);
    const main = document.getElementById('pdf-main-canvas');
    if (main) releaseCanvas(main);
    const task = currentLoadingTask;
    currentLoadingTask = null;
    currentPDF = null;
    if (task) {
      try { await task.destroy(); } catch { /* đang tải dở cũng không sao */ }
    }
  }

  /**
   * Render a page at high DPI and return as PNG Uint8Array
   * Used for AI OCR processing
   */
  async function renderPageForOCR(pageNum, dpi = 300) {
    if (!currentPDF) throw new Error('Chưa tải file PDF');
    const page = await currentPDF.getPage(pageNum);

    // Kẹp thẳng ở đây thay vì render to rồi thu nhỏ sau. Ảnh gửi đi vẫn y hệt,
    // nhưng đỉnh bộ nhớ giảm vài chục lần và bỏ hẳn một lượt resize.
    const base = page.getViewport({ scale: 1 });
    const longEdgePt = Math.max(base.width, base.height);
    const scale = Math.min(dpi / 72, OCR_MAX_EDGE / longEdgePt);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    // Làm tròn LÊN: gán số lẻ vào width/height là cắt xuống, mất 1px mép.
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    try {
      try {
        await page.render({ canvasContext: ctx, viewport }).promise;
      } finally {
        page.cleanup();
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Canvas toBlob failed');
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      // Trả bộ đệm canvas (hàng chục MB) ngay, kể cả khi render lỗi.
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function togglePage(pageNum) {
    const item = document.querySelector(`.thumbnail-item[data-page="${pageNum}"]`);
    if (selectedPages.has(pageNum)) {
      selectedPages.delete(pageNum);
      item?.classList.remove('selected');
    } else {
      selectedPages.add(pageNum);
      item?.classList.add('selected');
    }
    updateSelectionUI();
  }

  function selectAll() {
    for (let i = 1; i <= totalPages; i++) selectedPages.add(i);
    document.querySelectorAll('.thumbnail-item').forEach(t => t.classList.add('selected'));
    updateSelectionUI();
  }

  function deselectAll() {
    selectedPages.clear();
    document.querySelectorAll('.thumbnail-item').forEach(t => t.classList.remove('selected'));
    updateSelectionUI();
  }

  function updateSelectionUI() {
    const count = selectedPages.size;
    const badge = document.getElementById('selected-count');
    if (badge) badge.textContent = `Đã chọn: ${count}`;
    const btn = document.getElementById('btn-start-convert');
    if (btn) btn.disabled = count === 0;
  }

  /**
   * Đóng hẳn tài liệu đang mở (xoá file khỏi màn Xem trước, chuyển sang việc
   * khác): giải phóng worker PDF.js, bộ nhớ tài liệu và mọi canvas. Trước đây
   * chỉ loadFile tự huỷ tài liệu cũ, nên không có cách nào trả bộ nhớ khi
   * không mở file mới.
   */
  async function unload() {
    loadGeneration++; // lần tải dở (nếu có) sẽ tự bỏ kết quả
    await destroyCurrentDocument();
    currentFilePath = null;
    totalPages = 0;
    currentPageNum = 1;
    selectedPages.clear();
    const panel = document.getElementById('thumbnail-panel');
    if (panel) panel.innerHTML = '';
    updateSelectionUI();
  }

  function getSelectedPages() { return [...selectedPages].sort((a, b) => a - b); }
  function getCurrentFilePath() { return currentFilePath; }
  function getCurrentPageNum() { return currentPageNum; }

  return {
    loadFile, unload, destroyCurrentDocument, renderMainPage, renderPageForOCR,
    zoomIn, zoomOut, zoomFit,
    selectAll, deselectAll,
    getSelectedPages, getCurrentFilePath, getCurrentPageNum,
  };
})();

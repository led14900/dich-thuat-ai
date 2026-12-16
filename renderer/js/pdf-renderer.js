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
  // Mức zoom đang xem, để bấm thumbnail không nhảy về 1.4 trong khi nhãn
  // zoom vẫn ghi mức cũ.
  let currentScale = 1.4;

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
    await renderMainPage(1, currentScale);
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
        if (entry.isIntersecting) {
          const item = entry.target;
          const pageNum = parseInt(item.dataset.page);
          const canvas = item.querySelector('canvas');
          
          if (!canvas.dataset.rendered) {
            canvas.dataset.rendered = 'true';
            // Vẽ xong rồi thì không cần theo dõi nữa; 2500 mục vẫn nằm trong
            // observer là chi phí thừa mỗi lần cuộn.
            thumbnailObserver.unobserve(item);
            
            // Mỗi thumbnail chỉ vẽ một lần (đã unobserve), nên cache data URL
            // trước đây không bao giờ được đọc lại mà vẫn tốn một lượt
            // toDataURL đồng bộ cho từng trang.
            renderPageToCanvas(pageNum, canvas, 0.25).catch(() => {
              const ctx = canvas.getContext('2d');
              canvas.width = 120; canvas.height = 160;
              ctx.fillStyle = '#1b1813';
              ctx.fillRect(0, 0, 120, 160);
              ctx.fillStyle = '#6f675a';
              ctx.font = '11px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(`Tr. ${pageNum}`, 60, 85);
            });
          }
        }
      });
    }, { root: panel, rootMargin: '200px 0px' });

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

  async function renderMainPage(pageNum, scale = currentScale) {
    if (!currentPDF) return;
    currentPageNum = pageNum;
    currentScale = scale;
    const canvas = document.getElementById('pdf-main-canvas');
    if (!canvas) return;
    try {
      await renderPageToCanvas(pageNum, canvas, scale);
    } catch (err) {
      console.warn('renderMainPage error:', err);
    }
  }

  async function renderPageToCanvas(pageNum, canvas, scale = 1.0) {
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
      const viewport = page.getViewport({ scale });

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
      canvas.width = viewport.width;
      canvas.height = viewport.height;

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

  function getSelectedPages() { return [...selectedPages].sort((a, b) => a - b); }
  function getCurrentFilePath() { return currentFilePath; }
  function getCurrentPageNum() { return currentPageNum; }

  return {
    loadFile, renderMainPage, renderPageForOCR,
    selectAll, deselectAll,
    getSelectedPages, getCurrentFilePath, getCurrentPageNum,
  };
})();

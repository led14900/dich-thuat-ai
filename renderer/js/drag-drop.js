/**
 * drag-drop.js — Drag & drop and file selection for the drop zone
 */
window.DragDrop = (() => {
  function init(onFilesSelected) {
    const dz = document.getElementById('dropzone');
    if (!dz) return;

    // Thả file lệch ra ngoài dropzone thì Chromium mặc định mở thẳng file đó
    // trong cửa sổ app. Chặn ở cấp window (main.js cũng chặn will-navigate).
    ['dragover', 'drop'].forEach(e => window.addEventListener(e, ev => ev.preventDefault()));

    ['dragenter', 'dragover'].forEach(e => dz.addEventListener(e, ev => {
      ev.preventDefault(); dz.classList.add('drag-over');
    }));
    ['dragleave', 'drop'].forEach(e => dz.addEventListener(e, ev => {
      ev.preventDefault(); dz.classList.remove('drag-over');
    }));

    dz.addEventListener('drop', async ev => {
      const allowedExts = ['.pdf'];
      const files = [...ev.dataTransfer.files].filter(f => {
        const name = f.name.toLowerCase();
        return allowedExts.some(ext => name.endsWith(ext));
      });
      if (files.length) {
        // Electron 12+ with contextIsolation strips file.path;
        // must use webUtils.getPathForFile() via preload bridge.
        // Chỉ cần file đầu tiên (mỗi lần mở một tài liệu); preload đồng thời
        // xin quyền đọc file đó, nếu không PDF ngoài thư mục người dùng bị chặn.
        if (files.length > 1) UIManager.toast('Chỉ hỗ trợ một file mỗi lần. Đang mở file đầu tiên.', 'info');
        const p = await window.api.getPathForFile(files[0]);
        if (p) onFilesSelected([p]);
        else UIManager.toast('Không mở được file vừa thả', 'error');
      }
    });

    dz.addEventListener('click', async () => {
      const paths = await window.api.dialog.openFiles();
      if (paths?.length) onFilesSelected(paths);
    });

    document.getElementById('btn-browse')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const paths = await window.api.dialog.openFiles();
      if (paths?.length) onFilesSelected(paths);
    });
  }

  return { init };
})();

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

    // Đếm độ sâu: dragleave nổi bọt từ phần tử con (icon, chữ, nút) không được
    // tắt viền khi con trỏ vẫn nằm trong dropzone, nếu không viền nhấp nháy.
    let dragDepth = 0;
    dz.addEventListener('dragenter', ev => {
      ev.preventDefault(); dragDepth++; dz.classList.add('drag-over');
    });
    dz.addEventListener('dragover', ev => {
      ev.preventDefault(); dz.classList.add('drag-over');
    });
    dz.addEventListener('dragleave', ev => {
      ev.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dz.classList.remove('drag-over');
    });

    // Đang dịch thì không mở / xin quyền file khác (app.js cũng chặn, nhưng
    // chặn sớm ở đây để không cấp quyền đọc vô ích).
    const busy = () => {
      if (window.TranslateController?.isRunning?.()) {
        UIManager.toast('Đang dịch tài liệu — hãy đợi xong hoặc bấm Huỷ trước khi mở file khác.', 'warning');
        return true;
      }
      return false;
    };

    dz.addEventListener('drop', async ev => {
      ev.preventDefault();
      dragDepth = 0;
      dz.classList.remove('drag-over');
      const allowedExts = ['.pdf'];
      const dropped = [...(ev.dataTransfer?.files || [])];
      const files = dropped.filter(f => {
        const name = f.name.toLowerCase();
        return allowedExts.some(ext => name.endsWith(ext));
      });
      if (dropped.length && !files.length) {
        UIManager.toast('Chỉ hỗ trợ file PDF.', 'error');
        return;
      }
      if (files.length) {
        if (busy()) return;
        // Electron 12+ with contextIsolation strips file.path;
        // must use webUtils.getPathForFile() via preload bridge.
        // Chỉ cần file đầu tiên (mỗi lần mở một tài liệu); preload đồng thời
        // xin quyền đọc file đó, nếu không PDF ngoài thư mục người dùng bị chặn.
        if (files.length > 1) UIManager.toast('Chỉ hỗ trợ một file mỗi lần. Đang mở file đầu tiên.', 'info');
        let p = '';
        try {
          p = await window.api.getPathForFile(files[0]);
        } catch { /* thả thứ không phải file thật: coi như không mở được */ }
        if (p) onFilesSelected([p]);
        else UIManager.toast('Không mở được file vừa thả', 'error');
      }
    });

    // Một hàm mở hộp thoại dùng chung, có khoá: bấm đúp không mở hai hộp thoại.
    let dialogOpen = false;
    const openFileDialog = async () => {
      if (dialogOpen || busy()) return;
      dialogOpen = true;
      try {
        const paths = await window.api.dialog.openFiles();
        if (paths?.length) onFilesSelected(paths);
      } catch (err) {
        UIManager.toast(`Không mở được hộp thoại chọn file: ${err.message}`, 'error');
      } finally {
        dialogOpen = false;
      }
    };

    dz.addEventListener('click', openFileDialog);
    // Dropzone dùng được bằng bàn phím (Tab rồi Enter/Space).
    dz.addEventListener('keydown', (e) => {
      if (e.target === dz && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        openFileDialog();
      }
    });

    document.getElementById('btn-browse')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openFileDialog();
    });
  }

  return { init };
})();

/**
 * ui-manager.js — View navigation and toast notifications
 */
window.UIManager = (() => {
  const views = ['home', 'preview', 'convert', 'complete', 'settings', 'about', 'history', 'dashboard'];

  function showView(name) {
    views.forEach(v => {
      document.getElementById(`view-${v}`)?.classList.remove('active');
      document.querySelector(`[data-view="${v}"]`)?.classList.remove('active');
    });
    document.getElementById(`view-${name}`)?.classList.add('active');
    document.querySelector(`[data-view="${name}"]`)?.classList.add('active');
  }

  function toast(message, type = 'info', duration = 3500) {
    const icons = {
      success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️'
    };

    const container = document.getElementById('toast-container');
    if (!container) return;
    // Nhiều lỗi liên tiếp: chỉ giữ vài thông báo mới nhất, không phủ kín màn hình.
    const MAX_TOASTS = 5;
    while (container.children.length >= MAX_TOASTS) container.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    // Trình đọc màn hình đọc lỗi ngay, các loại khác đọc khi rảnh.
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    
    const iconSpan = document.createElement('span');
    iconSpan.textContent = icons[type] || icons.info;
    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    
    el.appendChild(iconSpan);
    el.appendChild(textSpan);
    container.appendChild(el);

    const dismiss = () => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(30px)';
      el.style.transition = '300ms ease';
      setTimeout(() => el.remove(), 300);
    };
    // Bấm vào thông báo để đóng sớm.
    el.addEventListener('click', dismiss, { once: true });
    setTimeout(dismiss, duration);
  }

  function formatTime(ms) {
    // Làm tròn tổng số giây đúng một lần rồi mới tách phút/giây: trước đây
    // Math.round(ms / 60000) biến 90s thành "2m 30s", và có lúc ra "1m 60s".
    const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
    return `${mins}m ${secs}s`;
  }

  function formatSize(bytes) {
    // Như formatTime: giá trị hỏng (undefined, null, NaN, số âm) thành 0,
    // không in ra "NaN MB" hay "null B".
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
  }

  /**
   * SECURITY: escape before interpolating any externally-sourced string into innerHTML.
   * Model IDs come from a user-configured endpoint (GET /models) and are therefore untrusted.
   */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  return { showView, toast, formatTime, formatSize, escapeHtml };
})();


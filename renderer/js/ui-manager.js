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
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    
    const iconSpan = document.createElement('span');
    iconSpan.textContent = icons[type];
    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    
    el.appendChild(iconSpan);
    el.appendChild(textSpan);
    if (container) container.appendChild(el);

    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(30px)';
      el.style.transition = '300ms ease';
      setTimeout(() => el.remove(), 300);
    }, duration);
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
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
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


/**
 * dashboard-ui.js — Controller for statistics reporting and visualization
 */
window.DashboardUI = (() => {
  let isInitialized = false;
  let cachedStats = [];

  async function init() {
    if (isInitialized) return;
    
    // Add "Dashboard" button to navigation sidebar dynamically (similar to HistoryUI)
    const settingsBtn = document.getElementById('nav-settings');
    const targetContainer = settingsBtn ? settingsBtn.parentNode : (document.querySelector('.nav-section') || document.getElementById('sidebar'));
    
    if (targetContainer && !document.getElementById('nav-dashboard')) {
      const dashBtn = document.createElement('button');
      dashBtn.className = 'nav-item';
      dashBtn.id = 'nav-dashboard';
      dashBtn.dataset.view = 'dashboard';
      dashBtn.innerHTML = `
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2" style="width: 18px; height: 18px;"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"></path></svg>
        <span>Thống kê</span>
      `;
      
      if (settingsBtn) {
        targetContainer.insertBefore(dashBtn, settingsBtn);
      } else {
        targetContainer.appendChild(dashBtn);
      }
 
      dashBtn.addEventListener('click', () => {
        UIManager.showView('dashboard');
        loadDashboard();
      });
    }

    let redrawTimeout;
    const triggerRedraw = () => {
      if (redrawTimeout) clearTimeout(redrawTimeout);
      redrawTimeout = setTimeout(() => {
        renderDashboardForPeriod();
      }, 50);
    };

    // Đổi cỡ / phóng to cửa sổ: canvas giữ kích thước pixel cũ nên bị kéo méo
    // hoặc mờ. Vẽ lại khi màn Thống kê đang mở.
    window.addEventListener('resize', () => {
      if (document.getElementById('view-dashboard')?.classList.contains('active')) triggerRedraw();
    });

    // Wire up filter change listeners
    document.getElementById('dash-period-select')?.addEventListener('change', triggerRedraw);
    document.getElementById('chart-view-select')?.addEventListener('change', triggerRedraw);

    // Wire up statistics cleanup modal logic
    document.getElementById('btn-reset-stats')?.addEventListener('click', () => {
      const modal = document.getElementById('stats-cleanup-modal');
      if (modal) modal.style.display = 'flex';
    });

    const closeModal = () => {
      const modal = document.getElementById('stats-cleanup-modal');
      if (modal) modal.style.display = 'none';
    };

    document.getElementById('btn-close-cleanup-modal')?.addEventListener('click', closeModal);
    document.getElementById('btn-cancel-cleanup')?.addEventListener('click', closeModal);

    let cleanupBusy = false;
    document.getElementById('btn-confirm-cleanup')?.addEventListener('click', async () => {
      // Bấm đúp: không mở hai hộp thoại xác nhận / gọi xoá hai lần.
      if (cleanupBusy) return;
      const type = document.getElementById('cleanup-time-select')?.value;
      if (!type) return;
      const days = type === 'all' ? null : parseInt(type, 10);
      if (type !== 'all' && (!Number.isInteger(days) || days <= 0)) return;
      cleanupBusy = true;
      const confirmBtn = document.getElementById('btn-confirm-cleanup');
      if (confirmBtn) confirmBtn.disabled = true;
      try {

      let confirmMsg = 'Bạn có chắc chắn muốn dọn dẹp thống kê?';
      if (type === 'all') {
        confirmMsg = 'Bạn có chắc chắn muốn XÓA TOÀN BỘ thống kê? Thao tác này không thể khôi phục!';
      }
      const ok = await window.api.dialog.confirm({
        message: confirmMsg,
        title: 'Xác nhận dọn dẹp'
      });
      if (ok) {
        try {
          if (type === 'all') {
            await window.api.stats.clear();
            UIManager.toast('Đã xóa toàn bộ thống kê', 'success');
          } else {
            const res = await window.api.stats.deleteOlderThan(days);
            // Mặc định của ô chọn là "cũ hơn 7 ngày". Dữ liệu mới tinh thì
            // không có gì để xoá, mà báo "Đã xóa 0 bản ghi" nghe như hỏng.
            if (res.deletedCount) {
              UIManager.toast(`Đã xóa ${res.deletedCount} bản ghi thống kê cũ`, 'success');
            } else {
              UIManager.toast(`Không có bản ghi nào cũ hơn ${days} ngày. Chọn "Xóa toàn bộ thống kê" nếu muốn xóa hết.`, 'info');
            }
          }
          closeModal();
          await loadDashboard(); // Reload statistics
        } catch (err) {
          UIManager.toast(`Lỗi dọn dẹp thống kê: ${err.message}`, 'error');
        }
      }
      } finally {
        cleanupBusy = false;
        if (confirmBtn) confirmBtn.disabled = false;
      }
    });

    isInitialized = true;
  }

  async function loadDashboard() {
    try {
      // Load stats from independent stats log instead of deletable history
      cachedStats = await window.api.stats.getAll();
      renderDashboardForPeriod();
    } catch (err) {
      console.error('Lỗi khi tải dashboard:', err);
      UIManager.toast(`Không tải được dữ liệu thống kê: ${err.message}`, 'error');
    }
  }

  function renderDashboardForPeriod() {
    const period = document.getElementById('dash-period-select')?.value || 'all';
    const now = new Date();
    
    // Filter statistics records based on selected period
    const filtered = cachedStats.filter(item => {
      if (!item.timestamp) return false;
      const date = new Date(item.timestamp);
      
      if (period === 'today') {
        return date.toDateString() === now.toDateString();
      } else if (period === 'month') {
        return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
      } else if (period === 'year') {
        return date.getFullYear() === now.getFullYear();
      }
      return true; // 'all'
    });

    // 1. Calculate basic statistics
    //
    // "Tổng tài liệu" đếm theo đường dẫn file, không phải số bản ghi. Dịch đi
    // dịch lại cùng một file vẫn là MỘT tài liệu; số lần dịch nằm ở thẻ riêng.
    // Bản ghi cũ (trước 1.2.10) không có documentKey/runId nên được đếm mỗi
    // bản một đơn vị, giữ nguyên con số người dùng đã quen thấy.
    const docKeys = new Set();
    const runKeys = new Set();
    filtered.forEach((item, i) => {
      docKeys.add(item.documentKey || `cu:${i}`);
      runKeys.add(item.runId || `cu:${i}`);
    });
    const totalFiles = docKeys.size;
    const totalRuns = runKeys.size;

    const totalTokens = filtered.reduce((sum, item) => sum + (item.totalTokens || 0), 0);
    const totalCost = filtered.reduce((sum, item) => sum + (item.costUSD || 0), 0);
    const totalPages = filtered.reduce((sum, item) => sum + (item.pagesProcessed || 0), 0);

    // Tỉ lệ thành công chỉ tính những lần chạy đến cùng. Người dùng bấm Huỷ là
    // lựa chọn của họ, không phải lỗi, mà trước đây vẫn bị kéo tụt tỉ lệ. Bản
    // ghi 'retry' là phần bù của một lần chạy, không phải một lần chạy riêng.
    // Đếm theo LẦN DỊCH (runId) như thẻ "số lần dịch": một runId xong một
    // phần rồi "Chạy tiếp" thành hoàn tất là một lần dịch thành công, lấy kết
    // quả của bản ghi mới nhất, không tính thành 1 thành công + 1 thất bại.
    const lastByRun = new Map();
    filtered.forEach((item, i) => {
      const st = item.status || (item.success === false ? 'cancelled' : 'completed');
      if (st === 'cancelled' || st === 'interrupted' || st === 'retry') return;
      const key = item.runId || `cu:${i}`;
      const prev = lastByRun.get(key);
      if (!prev || String(item.timestamp) >= String(prev.timestamp)) lastByRun.set(key, item);
    });
    const finishedRuns = [...lastByRun.values()];
    const successCount = finishedRuns.filter(item =>
      (item.status || 'completed') === 'completed' && item.success !== false).length;
    // Chưa có lần dịch nào chạy đến cùng trong kỳ: "—", không phải 0% (nghe
    // như mọi lần đều hỏng).
    const successRate = finishedRuns.length > 0
      ? `${Math.round((successCount / finishedRuns.length) * 100)}%` : '—';
    
    // Update Summary DOM Cards
    setText('dash-total-files', totalFiles);
    setText('dash-total-runs', totalRuns);
    setText('dash-total-pages', totalPages);
    setText('dash-total-tokens', totalTokens.toLocaleString('vi-VN'));
    setText('dash-total-cost', `$${totalCost.toFixed(4)}`);
    setText('dash-success-rate', successRate);
    
    // 2. Biểu đồ có bộ chọn riêng (14 ngày / 12 tháng / các năm) và tiêu đề
    // ghi rõ phạm vi đó, nên vẽ từ TOÀN BỘ thống kê. Lọc theo kỳ ở trên thì
    // chọn "Hôm nay" làm 13 ngày còn lại của biểu đồ "14 ngày qua" về 0.
    renderChart(cachedStats);

    // 3. Render breakdowns (filtered to the period)
    renderBreakdowns(filtered);
  }

  /**
   * Hai biểu đồ (chi phí, token) dùng chung cách gom nhóm theo thời gian và
   * cách vẽ: gom MỘT lượt qua thống kê cho cả hai, rồi vẽ bằng drawBarChart.
   * Trước đây mỗi biểu đồ chép riêng ~150 dòng giống hệt nhau, và chế độ
   * tháng gọi toLocaleDateString cho từng bản ghi chỉ để làm khoá tra cứu.
   */
  function renderChart(stats) {
    const view = document.getElementById('chart-view-select')?.value || 'day';
    const { labels, cost, tokens } = bucketStats(stats, view);

    const titles = {
      day: ['Chi phí 14 ngày qua (USD)', 'Tokens tiêu thụ 14 ngày qua'],
      month: ['Chi phí 12 tháng qua (USD)', 'Tokens tiêu thụ 12 tháng qua'],
      year: ['Chi phí theo các năm (USD)', 'Tokens tiêu thụ theo các năm'],
    }[view] || [];
    setText('chart-title', titles[0] || '');
    setText('tokens-chart-title', titles[1] || '');

    const styles = getComputedStyle(document.body);
    drawBarChart('dashboard-canvas', labels, cost, {
      minMax: 0.005,
      format: (v) => `$${v.toFixed(4)}`,
      highlight: styles.getPropertyValue('--accent').trim() || '#c8502d',
    });
    drawBarChart('dashboard-tokens-canvas', labels, tokens, {
      minMax: 1000,
      format: formatCompactNumber,
      highlight: styles.getPropertyValue('--warning').trim() || '#f97316',
    });
  }

  /** Khoá tháng theo giờ địa phương, có cả năm: "2026-12". Không phụ thuộc locale. */
  function monthKey(d) {
    return `${d.getFullYear()}-${d.getMonth() + 1}`;
  }

  /**
   * Các cột của biểu đồ (14 ngày / 12 tháng / 5 năm gần nhất) và tổng chi
   * phí, token của từng cột. Nhãn hiển thị tạo một lần cho mỗi cột, khoá tra
   * cứu là chuỗi số đơn giản.
   */
  function bucketStats(stats, view) {
    const now = new Date();
    const keys = [];
    const labels = [];
    const pad2 = (n) => String(n).padStart(2, '0');
    let keyOf;
    if (view === 'month') {
      // Lấy mùng 1 của từng tháng: setMonth() trên ngày 29–31 bị tràn sang
      // tháng sau, làm trùng một tháng và mất hẳn tháng khác.
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        keys.push(monthKey(d));
        labels.push(`${pad2(d.getMonth() + 1)}/${d.getFullYear()}`);
      }
      keyOf = monthKey;
    } else if (view === 'year') {
      for (let i = 4; i >= 0; i--) {
        const year = now.getFullYear() - i;
        keys.push(`${year}`);
        labels.push(`${year}`);
      }
      keyOf = (d) => `${d.getFullYear()}`;
    } else {
      // Khoá gom nhóm phải có cả năm: chỉ dùng "dd/mm" thì bản ghi cùng ngày
      // của năm trước bị cộng vào cột năm nay. "dd/mm" chỉ để hiển thị.
      for (let i = 13; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        keys.push(dayKey(d));
        labels.push(`${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`);
      }
      keyOf = dayKey;
    }

    const index = new Map(keys.map((k, i) => [k, i]));
    const cost = new Array(keys.length).fill(0);
    const tokens = new Array(keys.length).fill(0);
    for (const item of stats || []) {
      if (!item.timestamp) continue;
      const d = new Date(item.timestamp);
      if (Number.isNaN(d.getTime())) continue;
      const i = index.get(keyOf(d));
      if (i === undefined) continue;
      cost[i] += item.costUSD || 0;
      tokens[i] += item.totalTokens || 0;
    }
    return { labels, cost, tokens };
  }

  function formatCompactNumber(num) {
    if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    // Giá trị lưới là maxVal/4*i — số lẻ kiểu 709.5500000000001 tràn khỏi lề trái.
    return Math.round(num).toString();
  }

  /**
   * Vẽ biểu đồ cột lên canvas (nét trên màn hình HiDPI), cột cuối tô màu nhấn.
   * @param {{minMax: number, format: (v:number)=>string, highlight: string}} opts
   */
  function drawBarChart(canvasId, labels, dataPoints, { minMax, format, highlight }) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || labels.length === 0) return;
    const ctx = canvas.getContext('2d');

    const maxVal = Math.max(...dataPoints, minMax) * 1.15; // 15% padding on top for values

    // Support High DPI displays
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = rect.width || 600;
    const cssHeight = rect.height || 240;

    // Gán width/height là xoá canvas và đặt lại phép biến đổi.
    canvas.width = cssWidth * dpr;
    canvas.height = cssHeight * dpr;
    ctx.scale(dpr, dpr);

    const styles = getComputedStyle(document.body);
    const colorBorder = styles.getPropertyValue('--border').trim() || '#e3ddcf';
    const colorTextSec = styles.getPropertyValue('--text-secondary').trim() || '#6f675a';
    const colorTextPri = styles.getPropertyValue('--text-primary').trim() || '#1b1813';

    const paddingLeft = 55;
    const paddingRight = 15;
    const paddingTop = 25;
    const paddingBottom = 35;
    const width = cssWidth - paddingLeft - paddingRight;
    const height = cssHeight - paddingTop - paddingBottom;

    // Draw Y-axis grid lines and labels
    ctx.strokeStyle = colorBorder;
    ctx.lineWidth = 1;
    ctx.fillStyle = colorTextSec;
    ctx.font = '10px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'right';

    const gridCount = 4;
    for (let i = 0; i <= gridCount; i++) {
      const yVal = (maxVal / gridCount) * i;
      const y = paddingTop + height - (height / gridCount) * i;

      ctx.beginPath();
      // Nét đứt cho lưới bên trong, nét liền cho đường đáy.
      ctx.setLineDash(i > 0 ? [4, 4] : []);
      ctx.moveTo(paddingLeft, y);
      ctx.lineTo(paddingLeft + width, y);
      ctx.stroke();

      ctx.fillText(format(yVal), paddingLeft - 8, y + 3);
    }

    // Draw columns (Bar chart)
    // Không rộng quá ô của nó, nếu không cửa sổ hẹp thì các cột đè lên nhau.
    const colWidth = width / labels.length;
    const barWidth = Math.min(Math.max(colWidth * 0.45, 4), colWidth * 0.85);

    ctx.setLineDash([]); // Reset line dash

    labels.forEach((label, i) => {
      const value = dataPoints[i];
      const barHeight = (value / maxVal) * height;
      const x = paddingLeft + i * colWidth + (colWidth - barWidth) / 2;
      const y = paddingTop + height - barHeight;

      if (barHeight > 0) {
        ctx.fillStyle = (i === labels.length - 1) ? highlight : colorTextPri;
        drawRoundedRect(ctx, x, y, barWidth, barHeight, 2);

        // Render precise value above bar
        ctx.fillStyle = colorTextPri;
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(format(value), x + barWidth / 2, y - 5);
      }

      // Draw X-axis labels
      ctx.fillStyle = colorTextSec;
      ctx.font = '9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, x + barWidth / 2, paddingTop + height + 16);
    });
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.fill();
  }

  function renderBreakdowns(stats) {
    const modelData = {};
    const langData = {};
    
    // Cột "Tài liệu" và "lần dịch" phải đếm giống các thẻ tổng: theo
    // documentKey / runId, không theo số bản ghi. Một lần "Thử lại" hay "Chạy
    // tiếp" sinh thêm bản ghi nhưng không phải thêm một tài liệu hay lần dịch.
    // Trang, token, chi phí thì vẫn cộng đủ mọi bản ghi.
    stats.forEach((item, i) => {
      // Group by Model
      const model = item.model || 'Không rõ';
      if (!modelData[model]) {
        modelData[model] = { docs: new Set(), pages: 0, tokens: 0, cost: 0 };
      }
      modelData[model].docs.add(item.documentKey || `cu:${i}`);
      modelData[model].pages += (item.pagesProcessed || 0);
      modelData[model].tokens += (item.totalTokens || 0);
      modelData[model].cost += (item.costUSD || 0);
      
      // Group by Target Language
      const lang = item.targetLang || 'Giữ nguyên';
      if (!langData[lang]) {
        langData[lang] = new Set();
      }
      langData[lang].add(item.runId || `cu:${i}`);
    });
    for (const data of Object.values(modelData)) data.count = data.docs.size;
    for (const lang of Object.keys(langData)) langData[lang] = langData[lang].size;
    
    // Render Model Breakdown Table
    const tbody = document.getElementById('dash-model-breakdown');
    if (tbody) {
      // Sắp theo chi phí giảm dần, như bảng ngôn ngữ sắp theo số lần dịch.
      tbody.innerHTML = Object.entries(modelData)
        .sort((a, b) => b[1].cost - a[1].cost)
        .map(([model, data]) => `
        <tr style="border-bottom: 1px solid var(--border);">
          <td style="padding: 10px 8px; font-weight: 500; color: var(--text-primary);">${UIManager.escapeHtml(model)}</td>
          <td style="padding: 10px 8px;">${data.count.toLocaleString('vi-VN')}</td>
          <td style="padding: 10px 8px;">${data.pages.toLocaleString('vi-VN')}</td>
          <td style="padding: 10px 8px;">${data.tokens.toLocaleString('vi-VN')}</td>
          <td style="padding: 10px 8px; color: var(--success); font-weight: 500;">$${data.cost.toFixed(4)}</td>
        </tr>
      `).join('') || '<tr><td colspan="5" style="text-align:center; padding: 20px; color: var(--text-secondary);">Chưa có dữ liệu</td></tr>';
    }
    
    // Render Language Breakdown Table
    const langBody = document.getElementById('dash-lang-breakdown');
    if (langBody) {
      langBody.innerHTML = Object.entries(langData)
        .sort((a, b) => b[1] - a[1])
        .map(([lang, count]) => `
          <tr style="border-bottom: 1px solid var(--border);">
            <td style="padding: 10px 8px; font-weight: 500; color: var(--text-primary);">${UIManager.escapeHtml(lang)}</td>
            <td style="padding: 10px 8px;">${count} lần dịch</td>
          </tr>
        `).join('') || '<tr><td colspan="2" style="text-align:center; padding: 20px; color: var(--text-secondary);">Chưa có dữ liệu</td></tr>';
    }
  }

  /** Khoá ngày theo giờ địa phương, có cả năm: "2026-12-16". */
  function dayKey(d) {
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  return { init, loadDashboard };
})();

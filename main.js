const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { documentKeyFor } = require('./lib/atomic-json-store');
const { needsBilingualSections } = require('./lib/translate-output-mode');

// Giao diện là tông giấy sáng (renderer/styles/main.css), nên hộp thoại hệ
// thống và nền cửa sổ lúc khởi động cũng phải sáng — để 'dark' thì hộp thoại
// lệch tông và cửa sổ nháy nền tối trước khi trang kịp vẽ.
nativeTheme.themeSource = 'light';

app.setName('AI Translate');

// Register 'localfile:' as a privileged custom scheme BEFORE app is ready.
// Required so that dynamic import() calls from renderer can load local ESM modules
// (pdfjs-dist) without needing webSecurity:false.
// 'supportFetchAPI: true' is needed for net.fetch() in the protocol handler.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'localfile',
    privileges: {
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
    },
  },
]);

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    frame: false,          // Custom titlebar
    transparent: false,
    backgroundColor: '#f3efe6', // = --bg-base trong main.css
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,       // Required for pdfjs worker (pdf.worker.min.mjs as SharedArrayBuffer)
      webSecurity: true,   // Restored — pdfjs served via custom 'localfile:' protocol
    },
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    show: false,
    titleBarStyle: 'hidden',
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Cửa sổ chính chỉ được hiển thị index.html. Thả một file ra ngoài vùng
  // dropzone, hay một liên kết lạ, sẽ khiến Chromium điều hướng cả cửa sổ sang
  // file đó: mất giao diện, và trang mới vẫn còn preload với window.api.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const { protocol } = new URL(url);
      if (protocol === 'http:' || protocol === 'https:') shell.openExternal(url);
    } catch { /* URL hỏng thì thôi */ }
    return { action: 'deny' };
  });

  // Show window when ready (prevents flash)
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // DevTools in dev mode
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

let settingsManager;
let historyManager;
let statsManager;
let checkpointManager;

// App Lifecycle
// ────────────────────────────────────────
app.whenReady().then(() => {
  // Settings and History (initialized after app is ready so safeStorage is available)
  const SettingsManager = require('./lib/settings-manager');
  settingsManager = new SettingsManager();

  const HistoryManager = require('./lib/history-manager');
  historyManager = new HistoryManager(app.getPath('userData'));

  const StatsManager = require('./lib/stats-manager');
  statsManager = new StatsManager(app.getPath('userData'));
  statsManager.ensureStatsInitialized(historyManager);

  const RunCheckpointManager = require('./lib/run-checkpoint-manager');
  checkpointManager = new RunCheckpointManager(app.getPath('userData'));
  // Khong don o day nua: don truoc khi renderer kip khoi phuc thi mot lan dich
  // bo quen 8 ngay bi xoa ma chua he xuat hien trong Lich su. Renderer goi
  // 'checkpoint:prune' sau khi khoi phuc xong.

  // ── Register 'localfile:' custom protocol to serve local ESM modules (pdfjs) ──
  // This replaces webSecurity:false which was needed for file:// dynamic imports.
  // With this protocol, we can keep webSecurity:true for security.
  protocol.handle('localfile', (request) => {
    try {
      // request.url = 'localfile:///E:/Claude/Code/dich-thuat-ai/node_modules/pdfjs-dist/...'
      // Convert to file:// URL to get proper parsed pathname
      const fileUrl = request.url.replace(/^localfile:/, 'file:');
      const parsed = new URL(fileUrl);

      // pathname on Windows: '/E:/Claude/Code/...'
      // Remove leading slash on Windows to get 'E:/Claude/Code/...'
      let decodedPath = decodeURIComponent(parsed.pathname);
      if (process.platform === 'win32' && decodedPath.startsWith('/')) {
        decodedPath = decodedPath.slice(1);
      }

      const fullPath = path.normalize(decodedPath);
      const projectRoot = path.normalize(__dirname);
      const allowedBase = path.join(projectRoot, 'node_modules');

      // Security: restrict to node_modules only — never allow traversal outside
      if (!fullPath.startsWith(allowedBase + path.sep) && fullPath !== allowedBase) {
        console.error('[localfile] Blocked path traversal attempt:', fullPath);
        return new Response('Forbidden', { status: 403 });
      }

      // Serve the file. pathToFileURL mã hoá đúng các ký tự như # % ? trong
      // đường dẫn cài đặt; nối chuỗi thẳng thì '#' bị hiểu thành fragment.
      return net.fetch(pathToFileURL(fullPath).href);
    } catch (err) {
      console.error('[localfile] Protocol error:', err.message);
      return new Response('Internal Error', { status: 500 });
    }
  });

  createWindow();
  buildMenu();

  // KHÔNG đăng ký cả thư mục userData/temp: renderer không cần đọc ghi gì ở
  // đó qua IPC, mà đăng ký thì nó đọc/ghi được mọi file trong đó — kể cả file
  // cài đặt chứa thông tin xác thực.
  registerRecentFiles();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ────────────────────────────────────────
// Menu
// ────────────────────────────────────────
function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Mở tài liệu...',
          accelerator: 'CmdOrCtrl+O',
          click: () => { openFilePicker(); }
        },
        { type: 'separator' },
        {
          label: 'Thoát',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Alt+F4',
          click: () => app.quit()
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Về ứng dụng',
          click: () => {
            if (mainWindow) mainWindow.webContents.send('nav:about');
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ────────────────────────────────────────
// Path & URL Security Validation
// ────────────────────────────────────────

// Quyền đọc và quyền ghi tách riêng, theo TỪNG FILE chứ không theo thư mục:
// - allowedReadPaths: PDF người dùng chọn để mở (hộp thoại Mở, kéo thả, File
//   gần đây). Chỉ được đọc — không để renderer ghi đè lên tài liệu gốc.
// - allowedWritePaths: đích người dùng chọn trong hộp thoại Lưu. Được ghi,
//   và được đọc/mở lại (Mở file, Mở thư mục).
const allowedReadPaths = new Set();
const allowedWritePaths = new Set();

// Windows không phân biệt hoa thường trong đường dẫn: so sánh nguyên văn thì
// "D:\Docs" và "d:\docs" bị coi là hai file khác nhau.
function comparablePath(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function registerAllowedPath(filePath, { write = false } = {}) {
  if (!filePath || typeof filePath !== 'string') return;
  try {
    (write ? allowedWritePaths : allowedReadPaths).add(comparablePath(filePath));
  } catch (err) {
    console.error('Lỗi đăng ký đường dẫn được phép:', err);
  }
}

// Khớp với ghi chú "tối đa 200 MB" ở dropzone. Đọc cả file vào bộ nhớ rồi gửi
// qua IPC, nên chặn trước khi đọc chứ không phải sau.
const MAX_PDF_BYTES = 200 * 1024 * 1024;

/**
 * Danh sách đường dẫn được phép chỉ nằm trong bộ nhớ, nên sau khi khởi động
 * lại app thì file trong "File gần đây" nằm ngoài các thư mục an toàn (ví dụ
 * D:\tai-lieu.pdf) sẽ bị chặn dù chính người dùng đã chọn nó bằng hộp thoại.
 *
 * Nạp lại đúng những file đó khi khởi động. Chỉ nhận file .pdf còn tồn tại,
 * và đăng ký từng file một chứ không đăng ký thư mục chứa nó.
 */
function registerRecentFiles() {
  try {
    const recent = settingsManager?.get('recentFiles');
    if (!Array.isArray(recent)) return;

    for (const filePath of recent.slice(0, 50)) {
      if (typeof filePath !== 'string') continue;
      if (path.extname(filePath).toLowerCase() !== '.pdf') continue;
      if (!fs.existsSync(filePath)) continue;
      registerAllowedPath(filePath);
    }
  } catch (err) {
    console.error('Lỗi nạp lại file gần đây:', err.message);
  }
}

function isPathAllowed(filePath, isWrite = false) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const resolvedPath = comparablePath(filePath);
    
    // 1. Files the user explicitly picked: save targets may be read and written,
    //    opened documents may only be read.
    if (allowedWritePaths.has(resolvedPath)) return true;
    if (!isWrite && allowedReadPaths.has(resolvedPath)) return true;
    
    // 2. Safe system directories — allow writes to user's common document folders.
    //    This covers save dialogs that return paths outside explicitly registered dirs.
    //    Read access to .pdf files is ONLY granted from these safe dirs, not globally.
    const safeReadDirs = [
      os.homedir(),
      app.getPath('documents'),
      app.getPath('downloads'),
      app.getPath('desktop'),
    ];
    const safeWriteDirs = [
      os.homedir(),
      app.getPath('documents'),
      app.getPath('downloads'),
      app.getPath('desktop'),
    ];

    const ext = path.extname(resolvedPath).toLowerCase();

    const inside = (d) => {
      const base = comparablePath(d);
      return resolvedPath === base || resolvedPath.startsWith(base + path.sep);
    };
    if (!isWrite && ext === '.pdf') {
      // PDF read: only from safe user directories (not arbitrary system paths)
      return safeReadDirs.some(inside);
    }
    if (isWrite && (ext === '.md' || ext === '.txt' || ext === '.docx')) {
      // Write: only to safe user directories
      return safeWriteDirs.some(inside);
    }
  } catch (err) {
    console.error('Lỗi kiểm tra đường dẫn:', err);
  }
  return false;
}

// ────────────────────────────────────────
// IPC Handlers
// ────────────────────────────────────────

// Window controls
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.restore();
  else mainWindow?.maximize();
});
ipcMain.on('window:close', () => mainWindow?.close());

// File picker
async function openFilePicker() {
  if (!mainWindow) return;
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn tài liệu cần dịch',
    filters: [
      { name: 'Tài liệu PDF', extensions: ['pdf'] }
    ],
    properties: ['openFile']
  });
  if (!canceled && filePaths.length > 0) {
    filePaths.forEach(p => registerAllowedPath(p));
    mainWindow.webContents.send('files:selected', filePaths);
  }
}

ipcMain.handle('dialog:openFiles', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn tài liệu cần dịch',
    filters: [
      { name: 'Tài liệu PDF', extensions: ['pdf'] }
    ],
    // Mỗi lần chỉ mở một tài liệu (app.js cũng chỉ lấy file đầu tiên).
    properties: ['openFile']
  });
  if (!canceled && filePaths) {
    filePaths.forEach(p => registerAllowedPath(p));
  }
  return canceled ? [] : filePaths;
});

ipcMain.handle('dialog:saveFile', async (event, defaultName) => {
  // Tiêu đề và bộ lọc theo đuôi của tên gợi ý: "Xuất Markdown" dùng chung
  // handler này, trước đây bị ép bộ lọc .docx nên dễ lưu Markdown thành .docx.
  const name = typeof defaultName === 'string' && defaultName ? defaultName : 'output.docx';
  const isMarkdown = path.extname(name).toLowerCase() === '.md';
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: isMarkdown ? 'Lưu file Markdown' : 'Lưu file Word',
    defaultPath: name,
    filters: isMarkdown
      ? [{ name: 'Markdown', extensions: ['md'] }]
      : [{ name: 'Word Document', extensions: ['docx'] }]
  });
  if (!canceled && filePath) {
    registerAllowedPath(filePath, { write: true });
  }
  return canceled ? null : filePath;
});

ipcMain.handle('dialog:confirm', async (event, { message, title, type = 'question', buttons } = {}) => {
  if (!mainWindow) return false;
  // Hai nút: trả boolean như mọi nơi gọi cũ (nút đầu = true, đóng hộp thoại =
  // nút 2 = false). Ba nút: nút cuối là "Huỷ", đóng hộp thoại cũng là Huỷ, và
  // trả về CHỈ SỐ nút được bấm — để "đóng hộp thoại" không bị hiểu nhầm thành
  // lựa chọn thứ hai.
  const threeWay = Array.isArray(buttons) && buttons.length === 3;
  const labels = (Array.isArray(buttons) && (buttons.length === 2 || threeWay))
    ? buttons.map(String)
    : ['Xác nhận', 'Hủy bỏ'];
  const { response } = await dialog.showMessageBox(mainWindow, {
    type,
    buttons: labels,
    defaultId: 0,
    cancelId: labels.length - 1,
    title: title || 'Xác nhận',
    message: String(message ?? '')
  });
  return threeWay ? response : response === 0;
});

// Kéo thả: preload lấy đường dẫn thật từ File (webUtils) rồi gọi handler này.
// Renderer không gọi thẳng được kênh này (contextIsolation), nên chỉ những file
// người dùng thực sự thả vào mới được cấp quyền — và chỉ quyền ĐỌC một file PDF.
ipcMain.handle('fs:allowDroppedFile', async (event, filePath) => {
  if (typeof filePath !== 'string' || !filePath) return false;
  if (path.extname(filePath).toLowerCase() !== '.pdf') return false;
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile()) return false;
  } catch {
    return false;
  }
  registerAllowedPath(filePath);
  return true;
});

/**
 * File Word/Markdown đã lưu từ một lần trước (đường dẫn nằm trong Lịch sử).
 * Danh sách quyền chỉ nằm trong bộ nhớ, nên sau khi khởi động lại thì nút
 * "Mở file Word" trong Lịch sử bị chặn với file ngoài thư mục người dùng.
 * Chỉ nhận đuôi tài liệu, không bao giờ nhận file thực thi.
 */
async function isKnownOutputPath(filePath) {
  if (typeof filePath !== 'string' || !filePath || !historyManager) return false;
  const ext = path.extname(filePath).toLowerCase();
  if (!['.docx', '.md', '.txt'].includes(ext)) return false;
  try {
    const key = comparablePath(filePath);
    const { items } = await historyManager.getAll();
    return items.some(h => typeof h.outputPath === 'string' && h.outputPath
      && comparablePath(h.outputPath) === key);
  } catch {
    return false;
  }
}

ipcMain.handle('shell:openPath', async (event, filePath) => {
  if (!isPathAllowed(filePath) && !(await isKnownOutputPath(filePath))) {
    throw new Error('Đường dẫn không hợp lệ hoặc không được phép.');
  }
  try {
    const resolvedPath = path.resolve(filePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error('File không tồn tại.');
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const dangerousExtensions = ['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.js', '.sh', '.msi', '.com', '.scr', '.pif'];
    if (dangerousExtensions.includes(ext)) {
      throw new Error('Không thể mở file thực thi vì lý do bảo mật.');
    }
    // shell.openPath không ném lỗi: nó trả về chuỗi mô tả lỗi (rỗng = OK).
    const openError = await shell.openPath(resolvedPath);
    if (openError) throw new Error(openError);
  } catch (err) {
    console.error('Lỗi khi mở đường dẫn:', err);
    throw err;
  }
});

ipcMain.handle('shell:showItemInFolder', async (event, filePath) => {
  if (!isPathAllowed(filePath) && !(await isKnownOutputPath(filePath))) {
    throw new Error('Đường dẫn không hợp lệ hoặc không được phép.');
  }
  try {
    const resolvedPath = path.resolve(filePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error('File không tồn tại.');
    }
    shell.showItemInFolder(resolvedPath);
  } catch (err) {
    console.error('Lỗi khi mở file trong thư mục:', err);
    throw err;
  }
});

ipcMain.handle('shell:openExternal', async (event, url) => {
  if (!url) return;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      await shell.openExternal(url);
    } else {
      throw new Error('Chỉ chấp nhận các liên kết http:// hoặc https://');
    }
  } catch (err) {
    console.error('Lỗi khi mở liên kết ngoài:', err);
    throw err;
  }
});

// File system (async)
ipcMain.handle('fs:readFile', async (event, filePath) => {
  if (!isPathAllowed(filePath)) {
    throw new Error('Đường dẫn không hợp lệ hoặc không được phép.');
  }
  // Kiểm tra trước khi đọc: phải là file thường và không quá giới hạn, nếu
  // không một file vài GB sẽ bị đọc hết vào bộ nhớ của cả main lẫn renderer.
  const st = await fs.promises.stat(filePath);
  if (!st.isFile()) throw new Error('Đường dẫn không phải là file.');
  if (path.extname(filePath).toLowerCase() === '.pdf' && st.size > MAX_PDF_BYTES) {
    throw new Error(`File quá lớn (${Math.round(st.size / 1048576)} MB) — tối đa 200 MB.`);
  }
  return fs.promises.readFile(filePath);
});

ipcMain.handle('fs:writeFile', async (event, filePath, buffer) => {
  if (!isPathAllowed(filePath, true)) {
    throw new Error('Đường dẫn lưu file không hợp lệ hoặc không được phép.');
  }
  if (buffer === null || buffer === undefined) {
    await fs.promises.writeFile(filePath, '');
  } else {
    const data = typeof buffer === 'string' ? buffer : Buffer.from(buffer);
    await fs.promises.writeFile(filePath, data);
  }
  return true;
});

ipcMain.handle('fs:stat', async (event, filePath) => {
  if (!isPathAllowed(filePath)) {
    throw new Error('Đường dẫn không hợp lệ hoặc không được phép.');
  }
  try {
    const stat = await fs.promises.stat(filePath);
    return { size: stat.size, mtime: stat.mtime };
  } catch {
    return null;
  }
});

// Settings and History Handlers (initialized inside app.whenReady)
// So hieu phien ban cho man hinh Gioi thieu. Lay tu app.getVersion() (chinh la
// "version" trong package.json) de khong bao gio lech voi ban da dong goi.
ipcMain.handle('app:version', () => app.getVersion());

ipcMain.handle('settings:load', () => settingsManager.getAll());
ipcMain.handle('settings:save', (event, settings) => settingsManager.saveAll(settings));
ipcMain.handle('settings:get', (event, key) => settingsManager.get(key));
ipcMain.handle('settings:set', (event, key, value) => settingsManager.set(key, value));

// AI Connection Test & Model Listing
ipcMain.handle('ai:testConnection', async (event, { provider, model }) => {
  const { testConnection } = require('./lib/ai-translate-engine');
  return testConnection(provider, model, settingsManager);
});

ipcMain.handle('ai:listModels', async (event, { provider }) => {
  const { listModels } = require('./lib/ai-translate-engine');
  return listModels(provider, settingsManager);
});

// History
ipcMain.handle('history:getAll', (event, { page, pageSize } = {}) => historyManager.getAll(page, pageSize));
ipcMain.handle('history:add', async (event, item) => {
  const id = await historyManager.addEntry(item);

  // Lich su giu anh chup tong (nguoi dung thay "10/10 trang"), con thong ke
  // phai giu so gia tang cua rieng phien nay, khong thi "Chay tiep" cong lai
  // ca trang cua lan truoc.
  await statsManager.addRecord({
    ...item,
    documentKey: documentKeyFor(item.inputFile),
    pagesProcessed: item.pagesDelta ?? item.pagesProcessed,
  });
  return id;
});
ipcMain.handle('history:updateOutputPath', (event, { id, outputPath }) => historyManager.updateOutputPath(id, outputPath));
ipcMain.handle('history:updateEntry', (event, { id, fields }) => historyManager.updateEntry(id, fields));
ipcMain.handle('history:getMarkdown', (event, id) => historyManager.getMarkdown(id));
// Xoá mục lịch sử thì xoá luôn checkpoint của lần dịch đó, nếu không phần đã
// dịch vẫn nằm trên đĩa và app vẫn hỏi "Chạy tiếp" cho thứ người dùng đã xoá.
ipcMain.handle('history:delete', async (event, id) => {
  const entry = await historyManager.deleteEntry(id);
  if (entry?.runId) checkpointManager.clear(entry.runId);
  // Xoá nốt phần thống kê, nếu không người dùng xoá mục trong Lịch sử xong mở
  // Thống kê vẫn thấy y nguyên chi phí của lần dịch đó.
  if (entry) await statsManager.deleteForHistoryEntries([entry]);
  return true;
});

ipcMain.handle('history:clear', async () => {
  const removed = await historyManager.clearAll();
  for (const entry of removed) {
    if (entry.runId) checkpointManager.clear(entry.runId);
  }
  // Xoá hết lịch sử là xoá hết, kể cả thống kê — kể cả bản ghi cũ không còn
  // mục lịch sử nào trỏ tới.
  await statsManager.clearAll();
  return true;
});

// Stats
// ── Run checkpoints ──────────────────────────────────────────────
// Each finished page is persisted immediately so a cancel or crash on page 2400
// of 2500 does not throw away the whole run.
ipcMain.handle('checkpoint:append', (event, { runId, record }) => checkpointManager.append(runId, record));
ipcMain.handle('checkpoint:read', (event, runId) => checkpointManager.read(runId));
ipcMain.handle('checkpoint:list', () => checkpointManager.list());
ipcMain.handle('checkpoint:prune', (event, days) => checkpointManager.pruneOlderThan(days || 7));
ipcMain.handle('checkpoint:clear', (event, runId) => checkpointManager.clear(runId));
ipcMain.handle('checkpoint:saveMeta', (event, { runId, meta }) => checkpointManager.saveMeta(runId, meta));
ipcMain.handle('checkpoint:findForFile', (event, filePath) => checkpointManager.findForFile(filePath));

ipcMain.handle('stats:getAll', () => statsManager.getAll());
ipcMain.handle('stats:deleteOlderThan', (event, days) => statsManager.deleteOlderThan(days));
ipcMain.handle('stats:clearAll', () => statsManager.clearAll());
ipcMain.handle('stats:add', async (event, record) => {
  await statsManager.addRecord({
    ...record,
    documentKey: record.documentKey || documentKeyFor(record.inputFile),
  });
});

// PDF Processing (delegated to renderer via IPC — heavy lifting in renderer using pdfjs)
// DOCX generation (in main process)
ipcMain.handle('docx:generate', async (event, { pages, settings, outputPath } = {}) => {
  // Cùng chính sách với fs:writeFile: chỉ ghi vào đích người dùng chọn trong
  // hộp thoại Lưu (hoặc .docx/.md/.txt trong thư mục người dùng). Trước đây
  // renderer truyền đường dẫn gì cũng ghi.
  if (!isPathAllowed(outputPath, true)) {
    throw new Error('Đường dẫn lưu file không hợp lệ hoặc không được phép.');
  }
  const DocxGenerator = require('./lib/docx-generator');
  const generator = new DocxGenerator(settings);
  return generator.generate(pages, outputPath);
});

// Track active AI requests for abort support
const activeAbortControllers = new Map();

ipcMain.on('ai:abortAll', () => {
  for (const [id, controller] of activeAbortControllers) {
    controller.abort();
  }
  activeAbortControllers.clear();
});

// ============================================================================
// AI PROCESSING HANDLERS
// ============================================================================
// Flow:
// 1. Renderer (PDF.js) extracts raw image buffer of a PDF page.
// 2. Renderer sends buffer via IPC to main process (ai:extractPageText).
// 3. Main process calls Vertex AI to perform OCR/Text Extraction -> Markdown.
// 4. (Optional) Main process calls Vertex AI again to translate Markdown.
// 5. Results are returned to Renderer for UI display.
// ============================================================================

// Single page extract text / OCR (in main process — has access to AI SDKs)
ipcMain.handle('ai:extractPageText', async (event, { pageNum, base64, rawBuffer, settings, requestId }) => {
  const { buildProvider, DEFAULT_EXTRACT_PROMPT } = require('./lib/ai-translate-engine');
  const { withMathRule } = require('./lib/providers/translate-utils');
  const provider = buildProvider(settings.aiProvider, settingsManager);

  // rawBuffer = fast path (ArrayBuffer from renderer, Node wraps to Buffer)
  // base64 = legacy fallback
  const buf = rawBuffer
    ? Buffer.from(new Uint8Array(rawBuffer))
    : Buffer.from(base64, 'base64');

  const prompt = withMathRule(settings.customPrompt || DEFAULT_EXTRACT_PROMPT);
  
  const controller = new AbortController();
  activeAbortControllers.set(requestId, controller);

  try {
    const { text, usageStats } = await provider.processImageStream(buf, prompt, (chunk) => {
      if (!event.sender.isDestroyed()) event.sender.send('extract:chunk', { pageNum, chunk, requestId });
    }, { signal: controller.signal });

    // Send token usage stats to renderer
    if (usageStats && !event.sender.isDestroyed()) {
      event.sender.send('usage:stats', { pageNum, phase: 'extract', usageStats, requestId });
    }

    return text;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Đã hủy');
    throw new Error(`Trích xuất lỗi: ${err.message}`);
  } finally {
    activeAbortControllers.delete(requestId);
  }
});


// Single page translation (in main process)
ipcMain.handle('ai:translateText', async (event, { pageNum, text, targetLang, settings, requestId }) => {
  const { buildProvider } = require('./lib/ai-translate-engine');
  const provider = buildProvider(settings.aiProvider, settingsManager);

  const controller = new AbortController();
  activeAbortControllers.set(requestId, controller);

  try {
    const { text: resultText, bilingualSections, usageStats } = await provider.translateTextStream(
      text,
      targetLang,
      settings.sourceLanguage || 'auto',
      // Cả "xen kẽ" lẫn "2 cột" đều cần model trả về cặp gốc–dịch.
      needsBilingualSections(settings),
      (chunk) => {
        if (!event.sender.isDestroyed()) event.sender.send('translate:chunk', { pageNum, chunk, requestId });
      },
      { signal: controller.signal }
    );

    const result = { text: resultText, bilingualSections, usageStats };

    // Send token usage stats to renderer
    if (result?.usageStats && !event.sender.isDestroyed()) {
      event.sender.send('usage:stats', { pageNum, phase: 'translate', usageStats: result.usageStats, requestId });
    }

    return result;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Đã hủy');
    throw new Error(`Dịch Lỗi: ${err.message}`);
  } finally {
    activeAbortControllers.delete(requestId);
  }
});

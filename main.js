const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const crypto = require('crypto');
const { documentKeyFor } = require('./lib/atomic-json-store');
const { needsBilingualSections } = require('./lib/translate-output-mode');

// Giao diện là tông giấy sáng (renderer/styles/main.css), nên hộp thoại hệ
// thống và nền cửa sổ lúc khởi động cũng phải sáng — để 'dark' thì hộp thoại
// lệch tông và cửa sổ nháy nền tối trước khi trang kịp vẽ.
nativeTheme.themeSource = 'light';

app.setName('AI Translate');

// Chỉ một tiến trình app được chạy: hai cửa sổ cùng giữ cache cài đặt, lịch sử,
// thống kê, checkpoint trong RAM và cùng ghi vào userData sẽ ghi đè mất dữ
// liệu của nhau. Mở lần hai thì đưa cửa sổ đang có lên trước.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

// Register 'localfile:' as a privileged custom scheme BEFORE app is ready.
// Required so that dynamic import() calls from renderer can load local ESM modules
// (pdfjs-dist) without needing webSecurity:false.
// 'supportFetchAPI: true' is needed for net.fetch() in the protocol handler.
// corsEnabled: từ Electron 33+ (Chromium mới), import() module từ trang file://
// sang scheme tuỳ chỉnh là yêu cầu CORS; tắt CORS thì Chromium chặn hẳn và
// PDF.js không nạp được. Handler bên dưới trả kèm Access-Control-Allow-Origin
// (chỉ phục vụ file trong node_modules, không có gì bí mật).
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'localfile',
    privileges: {
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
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
      // Bật sandbox của Chromium: preload chỉ dùng contextBridge, ipcRenderer,
      // webUtils (đều có trong preload sandbox), còn PDF.js chạy được với
      // sandbox vì nạp qua giao thức localfile:. Ghi chú cũ "cần cho worker
      // pdfjs" là sai — tắt sandbox chỉ làm mất lớp bảo vệ khi renderer xử lý
      // PDF lạ.
      sandbox: true,
      webSecurity: true,   // Restored — pdfjs served via custom 'localfile:' protocol
    },
    // Icon cửa sổ/thanh tác vụ (bản 256px). File .ico để đóng gói nằm ở build/.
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

  // Báo trạng thái phóng to cho thanh tiêu đề tự vẽ (nhấp đúp, Win+↑/↓ cũng
  // đổi trạng thái mà renderer không biết).
  const sendWindowState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:state', { maximized: mainWindow.isMaximized() });
    }
  };
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);

  // Trang bị tải lại (Ctrl+R), renderer sập, hay cửa sổ đóng: renderer mới
  // không còn biết các yêu cầu AI cũ, để chúng chạy tiếp là tốn token vô ích.
  const wc = mainWindow.webContents;
  wc.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) abortAllActiveRequests();
  });
  wc.on('render-process-gone', () => abortAllActiveRequests());

  mainWindow.on('closed', () => {
    abortAllActiveRequests();
    mainWindow = null;
  });
}

let settingsManager;
let historyManager;
let statsManager;
let checkpointManager;

// App Lifecycle
// ────────────────────────────────────────
app.whenReady().then(() => {
  // Tiến trình thứ hai: đã gọi app.quit(), không khởi tạo gì nữa.
  if (!gotSingleInstanceLock) return;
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
      // So sánh không phân biệt hoa thường trên Windows (comparablePath): URL
      // có thể mang "e:/" trong khi __dirname là "E:\" — so nguyên văn thì
      // chặn nhầm và PDF.js không nạp được.
      const fullKey = comparablePath(fullPath);
      const baseKey = comparablePath(allowedBase);
      if (!fullKey.startsWith(baseKey + path.sep) && fullKey !== baseKey) {
        console.error('[localfile] Blocked path traversal attempt:', fullPath);
        return new Response('Forbidden', { status: 403 });
      }

      // Serve the file. pathToFileURL mã hoá đúng các ký tự như # % ? trong
      // đường dẫn cài đặt; nối chuỗi thẳng thì '#' bị hiểu thành fragment.
      return net.fetch(pathToFileURL(fullPath).href).then((res) => {
        const headers = new Headers(res.headers);
        headers.set('Access-Control-Allow-Origin', '*');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      });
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

app.on('before-quit', () => abortAllActiveRequests());

// ────────────────────────────────────────
// Menu
// ────────────────────────────────────────
function buildMenu() {
  const isDev = process.argv.includes('--dev');
  const template = [
    {
      label: 'Tệp',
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
    // Không có menu Sửa thì trên macOS Cmd+C/V (dán API key) không chạy.
    {
      label: 'Chỉnh sửa',
      submenu: [
        { role: 'undo', label: 'Hoàn tác' },
        { role: 'redo', label: 'Làm lại' },
        { type: 'separator' },
        { role: 'cut', label: 'Cắt' },
        { role: 'copy', label: 'Sao chép' },
        { role: 'paste', label: 'Dán' },
        { role: 'selectAll', label: 'Chọn tất cả' }
      ]
    },
    {
      label: 'Hiển thị',
      submenu: [
        // Tải lại giữa lúc dịch làm mất trạng thái của lần dịch: chỉ cho ở
        // chế độ phát triển (--dev).
        ...(isDev ? [
          { role: 'reload', label: 'Tải lại' },
          { role: 'forceReload', label: 'Tải lại (bỏ cache)' },
          { type: 'separator' },
        ] : []),
        { role: 'togglefullscreen', label: 'Toàn màn hình' }
      ]
    },
    {
      label: 'Trợ giúp',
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

    // Không gọi fs.existsSync ở đây: đường dẫn trên ổ mạng đang mất kết nối
    // làm treo khởi động cả chục giây. Đăng ký file không còn tồn tại cũng vô
    // hại — chỉ quyền ĐỌC đúng file đó, và fs:readFile tự báo lỗi khi mở.
    for (const filePath of recent.slice(0, 50)) {
      if (typeof filePath !== 'string') continue;
      if (path.extname(filePath).toLowerCase() !== '.pdf') continue;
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
    //    KHÔNG gồm cả thư mục home: userData (cài đặt có thông tin xác thực,
    //    lịch sử) nằm trong đó. Mọi file người dùng chọn qua hộp thoại, kéo
    //    thả hay File gần đây đã được cấp quyền theo từng file ở bước 1.
    const safeReadDirs = [
      app.getPath('documents'),
      app.getPath('downloads'),
      app.getPath('desktop'),
    ];
    const safeWriteDirs = [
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
  // Cửa sổ đã đóng thì không có cửa sổ cha cho hộp thoại.
  if (!mainWindow || mainWindow.isDestroyed()) return [];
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
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: isMarkdown ? 'Lưu file Markdown' : 'Lưu file Word',
    defaultPath: name,
    filters: isMarkdown
      ? [{ name: 'Markdown', extensions: ['md'] }]
      : [{ name: 'Word Document', extensions: ['docx'] }]
  });
  if (canceled || !filePath) return null;
  // Chỉ cấp quyền ghi cho đuôi tài liệu. Gõ tay ".lnk", ".hta"... vào ô tên
  // file thì không được cấp, nếu không shell:openPath sẽ mở được nó sau đó.
  if (!SAVE_EXTENSIONS.includes(path.extname(filePath).toLowerCase())) {
    throw new Error('Chỉ lưu được file .docx, .md hoặc .txt.');
  }
  registerAllowedPath(filePath, { write: true });
  return filePath;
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
// Đuôi tài liệu app được phép ghi (hộp thoại Lưu) và mở bằng ứng dụng mặc định.
const SAVE_EXTENSIONS = ['.docx', '.md', '.txt'];
const OPENABLE_EXTENSIONS = ['.pdf', ...SAVE_EXTENSIONS];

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
    // Danh sách TRẮNG thay cho danh sách đen: trên Windows còn vô số đuôi chạy
    // được (.lnk, .hta, .jar, .wsf, .reg, .url...) mà danh sách đen bỏ sót.
    if (!OPENABLE_EXTENSIONS.includes(ext)) {
      throw new Error('Chỉ mở được file tài liệu (.pdf, .docx, .md, .txt).');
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

/**
 * recentFiles được nạp lại thành quyền ĐỌC lúc khởi động (registerRecentFiles),
 * nên renderer không được tự thêm đường dẫn tuỳ ý vào đó. Chỉ giữ file đã có
 * quyền đọc trong phiên này (người dùng chọn/thả) hoặc đã nằm sẵn trong danh
 * sách trước đó.
 */
function sanitizeRecentFiles(list) {
  if (!Array.isArray(list)) return list;
  const prev = settingsManager.get('recentFiles');
  const known = new Set((Array.isArray(prev) ? prev : [])
    .filter(p => typeof p === 'string').map(comparablePath));
  return list.filter(p => typeof p === 'string' && p
    && (allowedReadPaths.has(comparablePath(p)) || known.has(comparablePath(p))));
}

// ── Thông tin xác thực chỉ nằm ở main ──────────────────────────────
// Renderer (nơi xử lý PDF lạ và nội dung model trả về) không bao giờ nhận
// API key hay Service Account JSON: settings:load/get trả bản đã che, chỉ kèm
// cờ "đã có khoá". Khi lưu, ô khoá để trống nghĩa là GIỮ khoá đang lưu; muốn
// xoá thì gửi cờ clearApiKey / clearServiceAccount.
const SECRET_FIELDS = [
  { block: 'geminiAPI', field: 'apiKey', flag: 'hasApiKey', clear: 'clearApiKey' },
  { block: 'openaiCompatible', field: 'apiKey', flag: 'hasApiKey', clear: 'clearApiKey' },
  { block: 'vertexAI', field: 'serviceAccountJson', flag: 'hasServiceAccount', clear: 'clearServiceAccount' },
];

function hasSecretValue(v) {
  if (typeof v === 'string') return v.trim() !== '';
  return !!(v && typeof v === 'object');
}

/** Email của Service Account đã lưu, để trang Cài đặt cho biết đang dùng khoá nào (không lộ private key). */
function serviceAccountEmail(sa) {
  try {
    const obj = typeof sa === 'string' ? JSON.parse(sa) : sa;
    return obj && typeof obj.client_email === 'string' ? obj.client_email : '';
  } catch {
    return '';
  }
}

function redactBlock(block, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const spec = SECRET_FIELDS.find(s => s.block === block);
  if (!spec) return value;
  const secret = value[spec.field];
  const out = { ...value, [spec.field]: '', [spec.flag]: hasSecretValue(secret) };
  // Dấu vân tay ngắn (không suy ngược ra khoá): renderer biết khoá đã ĐỔI để
  // kiểm tra kết nối lại, mà không cần cầm khoá.
  out.secretFingerprint = hasSecretValue(secret)
    ? crypto.createHash('sha256').update(typeof secret === 'string' ? secret : JSON.stringify(secret)).digest('hex').slice(0, 12)
    : '';
  if (block === 'vertexAI') out.serviceAccountEmail = serviceAccountEmail(value.serviceAccountJson);
  return out;
}

function redactSettings(all) {
  if (!all || typeof all !== 'object') return all;
  const out = { ...all };
  for (const { block } of SECRET_FIELDS) {
    if (block in out) out[block] = redactBlock(block, out[block]);
  }
  return out;
}

function originOf(u) {
  try { return new URL(String(u || '').trim()).origin; } catch { return null; }
}

/**
 * Ghép khoá đã lưu vào một khối cấu hình renderer gửi lên (đã bị che).
 * - Ô khoá trống / không gửi: giữ khoá đang lưu.
 * - Có cờ clear*: xoá khoá.
 * - OpenAI Compatible đổi sang máy chủ khác (khác origin) mà không nhập khoá
 *   mới: KHÔNG mang khoá cũ sang, nếu không khoá của nhà cung cấp A bị gửi cho
 *   máy chủ B.
 * Cờ hiển thị (has*, serviceAccountEmail) bị bỏ trước khi ghi.
 */
function resolveSecretBlock(block, incoming, stored) {
  const spec = SECRET_FIELDS.find(s => s.block === block);
  if (!spec || !incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return incoming;
  const out = { ...incoming };
  const wantsClear = out[spec.clear] === true;
  delete out[spec.flag];
  delete out[spec.clear];
  delete out.secretFingerprint;
  if (block === 'vertexAI') delete out.serviceAccountEmail;
  if (wantsClear) {
    out[spec.field] = '';
    return out;
  }
  if (!hasSecretValue(out[spec.field])) {
    const keep = stored && typeof stored === 'object' ? stored[spec.field] : '';
    const sameEndpoint = block !== 'openaiCompatible' || !('baseUrl' in out)
      || originOf(out.baseUrl) === originOf(stored?.baseUrl);
    out[spec.field] = sameEndpoint && hasSecretValue(keep) ? keep : '';
  }
  return out;
}

function resolveIncomingSettings(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const stored = settingsManager.getAll();
  const out = { ...settings };
  for (const { block } of SECRET_FIELDS) {
    if (block in out) out[block] = resolveSecretBlock(block, out[block], stored[block]);
  }
  return out;
}

/**
 * Cấu hình tạm để Xác thực / Kiểm tra bản nháp trên form mà KHÔNG ghi xuống
 * đĩa: cài đặt đã lưu + phần nháp (khoá trống = khoá đã lưu). Trước đây
 * renderer phải lưu bản nháp rồi khôi phục bản cũ, nên phải cầm được khoá.
 */
function draftSettingsSource(draft) {
  if (!draft || typeof draft !== 'object') return settingsManager;
  const stored = settingsManager.getAll();
  const resolved = resolveIncomingSettings(draft);
  const merged = { ...stored, ...resolved };
  for (const { block } of SECRET_FIELDS) {
    if (resolved[block] && typeof resolved[block] === 'object') {
      merged[block] = { ...(stored[block] || {}), ...resolved[block] };
    }
  }
  return { getAll: () => merged, get: (k) => merged[k] };
}

ipcMain.handle('settings:load', () => redactSettings(settingsManager.getAll()));
ipcMain.handle('settings:save', (event, settings) => {
  if (settings && typeof settings === 'object' && 'recentFiles' in settings) {
    settings = { ...settings, recentFiles: sanitizeRecentFiles(settings.recentFiles) };
  }
  return settingsManager.saveAll(resolveIncomingSettings(settings));
});
ipcMain.handle('settings:get', (event, key) => redactBlock(key, settingsManager.get(key)));
ipcMain.handle('settings:set', (event, key, value) => {
  if (key === 'recentFiles') value = sanitizeRecentFiles(value);
  else if (SECRET_FIELDS.some(s => s.block === key)) {
    value = resolveSecretBlock(key, value, settingsManager.get(key));
  }
  return settingsManager.set(key, value);
});

// AI Connection Test & Model Listing — `draft` là cấu hình đang nhập trên form
// (chưa lưu); thiếu thì dùng cài đặt đã lưu.
ipcMain.handle('ai:testConnection', async (event, { provider, model, draft } = {}) => {
  const { testConnection } = require('./lib/ai-translate-engine');
  return testConnection(provider, model, draftSettingsSource(draft));
});

ipcMain.handle('ai:listModels', async (event, { provider, draft } = {}) => {
  const { listModels } = require('./lib/ai-translate-engine');
  return listModels(provider, draftSettingsSource(draft));
});

// History
ipcMain.handle('history:getAll', (event, { page, pageSize } = {}) => historyManager.getAll(page, pageSize));
// outputPath trong Lịch sử được isKnownOutputPath tin để cho mở file
// (shell:openPath), nên chỉ nhận đích người dùng đã chọn trong hộp thoại Lưu.
function acceptableOutputPath(p) {
  return typeof p === 'string' && (p === '' || allowedWritePaths.has(comparablePath(p)));
}

ipcMain.handle('history:add', async (event, item) => {
  if (item && !acceptableOutputPath(item.outputPath ?? '')) item = { ...item, outputPath: '' };
  const id = await historyManager.addEntry(item);

  // Lich su giu anh chup tong (nguoi dung thay "10/10 trang"), con thong ke
  // phai giu so gia tang cua rieng phien nay, khong thi "Chay tiep" cong lai
  // ca trang cua lan truoc.
  // Mục Lịch sử đã ghi xong: lỗi ghi thống kê không được làm cả lệnh báo hỏng,
  // nếu không renderer không nhận được id, giữ checkpoint và lần sau ghi thêm
  // một mục Lịch sử trùng.
  try {
    await statsManager.addRecord({
      ...item,
      documentKey: documentKeyFor(item.inputFile),
      pagesProcessed: item.pagesDelta ?? item.pagesProcessed,
    });
  } catch (err) {
    console.error('Không ghi được thống kê cho mục lịch sử:', err);
  }
  return id;
});
ipcMain.handle('history:updateOutputPath', (event, { id, outputPath }) => {
  if (!acceptableOutputPath(outputPath)) {
    throw new Error('Đường dẫn lưu file không hợp lệ hoặc không được phép.');
  }
  return historyManager.updateOutputPath(id, outputPath);
});
ipcMain.handle('history:updateEntry', (event, { id, fields } = {}) => {
  if (fields && typeof fields === 'object' && 'outputPath' in fields
      && !acceptableOutputPath(fields.outputPath)) {
    const { outputPath, ...rest } = fields;
    fields = rest;
  }
  return historyManager.updateEntry(id, fields);
});
ipcMain.handle('history:getMarkdown', (event, id) => historyManager.getMarkdown(id));
// Xoá mục lịch sử thì xoá luôn checkpoint của lần dịch đó, nếu không phần đã
// dịch vẫn nằm trên đĩa và app vẫn hỏi "Chạy tiếp" cho thứ người dùng đã xoá.
ipcMain.handle('history:delete', async (event, id) => {
  const entry = await historyManager.deleteEntry(id);
  // "Chạy tiếp" dùng lại runId nhưng mỗi phiên có mục Lịch sử riêng: còn mục
  // khác cùng runId thì checkpoint vẫn là của nó (phần dịch dang dở mới hơn),
  // không xoá. (clear() là hàm đồng bộ.)
  if (entry?.runId) {
    const { items } = await historyManager.getAll();
    if (!items.some(h => h.runId === entry.runId)) checkpointManager.clear(entry.runId);
  }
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

// Track active AI requests for abort support. Dùng Set chứ không Map theo
// requestId: requestId do renderer gửi, thiếu hoặc trùng thì controller trước
// bị ghi đè và không bao giờ bị huỷ nữa.
const activeAbortControllers = new Set();

function abortAllActiveRequests() {
  for (const controller of activeAbortControllers) {
    try { controller.abort(); } catch { /* bỏ qua */ }
  }
  activeAbortControllers.clear();
}

ipcMain.on('ai:abortAll', () => abortAllActiveRequests());

// SDK/provider có thể báo huỷ bằng tên khác hoặc bọc lại lỗi: tin vào chính
// tín hiệu huỷ trước.
function isAbortError(err, controller) {
  return controller.signal.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
}

/**
 * Model của LẦN DỊCH: renderer gửi kèm bản cài đặt chụp lúc bắt đầu. Đổi model
 * trong Cài đặt giữa chừng thì các trang sau vẫn dùng đúng model đã ghi vào
 * Lịch sử. (Khoá API / endpoint vẫn đọc từ cài đặt hiện tại.)
 */
function runModelOf(settings) {
  const key = { 'vertex-ai': 'vertexAI', 'gemini-api': 'geminiAPI', 'openai-compatible': 'openaiCompatible' }[settings?.aiProvider];
  const model = key ? settings?.[key]?.model : null;
  return typeof model === 'string' && model.trim() ? model : null;
}

/** Ảnh trang từ renderer: dùng thẳng vùng nhớ, không chép hai lần. */
function pageImageBuffer(rawBuffer, base64) {
  if (rawBuffer) {
    if (Buffer.isBuffer(rawBuffer)) return rawBuffer;
    if (ArrayBuffer.isView(rawBuffer)) {
      return Buffer.from(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);
    }
    if (rawBuffer instanceof ArrayBuffer) return Buffer.from(rawBuffer);
  }
  if (typeof base64 === 'string' && base64) return Buffer.from(base64, 'base64');
  throw new Error('Thiếu dữ liệu ảnh trang.');
}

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
  const provider = buildProvider(settings.aiProvider, settingsManager, runModelOf(settings));

  // rawBuffer = fast path (ArrayBuffer from renderer, Node wraps to Buffer)
  // base64 = legacy fallback
  const buf = pageImageBuffer(rawBuffer, base64);

  const prompt = withMathRule(settings.customPrompt || DEFAULT_EXTRACT_PROMPT);
  
  const controller = new AbortController();
  activeAbortControllers.add(controller);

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
    if (isAbortError(err, controller)) throw new Error('Đã hủy');
    throw new Error(`Trích xuất lỗi: ${err.message}`);
  } finally {
    activeAbortControllers.delete(controller);
  }
});


// Single page translation (in main process)
ipcMain.handle('ai:translateText', async (event, { pageNum, text, targetLang, settings, requestId }) => {
  const { buildProvider } = require('./lib/ai-translate-engine');
  const provider = buildProvider(settings.aiProvider, settingsManager, runModelOf(settings));

  const controller = new AbortController();
  activeAbortControllers.add(controller);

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
    if (isAbortError(err, controller)) throw new Error('Đã hủy');
    throw new Error(`Dịch lỗi: ${err.message}`);
  } finally {
    activeAbortControllers.delete(controller);
  }
});

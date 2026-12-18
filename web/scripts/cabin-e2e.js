#!/usr/bin/env node
/**
 * Kiểm thử đầu-cuối (Playwright) cho giao diện Dịch Cabin trực tiếp:
 * - Desktop 1366×900: đăng nhập giả → /app/cabin → Bắt đầu → thu âm AudioWorklet →
 *   chữ gốc/dịch chạy dần → reconnecting → resumed → phụ đề toàn màn hình → Dừng →
 *   lưu lịch sử IndexedDB → tải .md & .txt → kịch bản low_balance & insufficient_credit.
 * - Quản trị /admin → tab Cabin: hiển thị model Live, sửa & lưu settings, dừng phiên đang chạy.
 * - Điện thoại 390×844 (iPhone 13): ẩn lựa chọn Âm thanh tab, không tràn ngang,
 *   chạy đủ luồng bắt đầu → chữ chạy → reconnecting → dừng → lưu lịch sử → tải .md.
 * - Chụp ảnh kiểm chứng vào /tmp/cabin-b-shots/ và đảm bảo không có lỗi console/pageerror.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium, devices } = require('playwright');

const APP_URL = (process.env.E2E_APP_URL || 'http://localhost:3250').replace(/\/+$/, '');
const MOCK_URL = (process.env.E2E_MOCK_URL || 'http://localhost:3260').replace(/\/+$/, '');
const SHOTS_DIR = process.env.E2E_SHOTS_DIR || '/tmp/cabin-b-shots';

fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function mockPost(pathname, body) {
  const res = await fetch(`${MOCK_URL}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Mock POST ${pathname} lỗi ${res.status}`);
  return res.json();
}

async function mockHealth() {
  const res = await fetch(`${MOCK_URL}/__mock/health`);
  if (!res.ok) throw new Error(`Mock health lỗi ${res.status}`);
  return res.json();
}

/** Đăng nhập giả qua CredentialsProvider 'dev' của NextAuth (DEV_LOGIN=1). */
async function devLogin(context, email) {
  const csrfRes = await context.request.get(`${APP_URL}/api/auth/csrf`);
  assert.strictEqual(csrfRes.status(), 200, 'GET /api/auth/csrf phải trả 200');
  const { csrfToken } = await csrfRes.json();
  assert.ok(csrfToken, 'Thiếu csrfToken');

  const loginRes = await context.request.post(`${APP_URL}/api/auth/callback/dev`, {
    form: {
      csrfToken,
      email,
      json: 'true',
      callbackUrl: `${APP_URL}/app/cabin`,
    },
  });
  assert.ok(loginRes.status() < 400, `Đăng nhập dev thất bại: HTTP ${loginRes.status()}`);
}

function attachErrorCollector(page, tag) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`[${tag} console.error] ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[${tag} pageerror] ${err?.message || String(err)}`);
  });
  return errors;
}

async function readDownloadContent(download) {
  const tmpPath = path.join(SHOTS_DIR, `dl-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(tmpPath);
  const content = fs.readFileSync(tmpPath, 'utf8');
  return { filename: download.suggestedFilename(), content };
}

async function runDesktopFlow(browser) {
  console.log('1) Kiểm tra chuyển hướng chưa đăng nhập & trang công khai /dich-cabin…');
  const anonCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const anonPage = await anonCtx.newPage();
  const anonErrors = attachErrorCollector(anonPage, 'anon');

  await anonPage.goto(`${APP_URL}/app/cabin`, { waitUntil: 'networkidle' });
  assert.ok(anonPage.url().includes('/login'), `Chưa đăng nhập phải chuyển về /login, nhận: ${anonPage.url()}`);

  await anonPage.goto(`${APP_URL}/dich-cabin`, { waitUntil: 'networkidle' });
  const webCta = anonPage.locator('a[href="/app/cabin"]', { hasText: 'Dùng ngay trên web' });
  await webCta.waitFor({ state: 'visible', timeout: 10000 });
  assert.strictEqual(anonErrors.length, 0, `Lỗi trang công khai: ${anonErrors.join('; ')}`);
  await anonCtx.close();

  console.log('2) Kiểm tra luồng Desktop 1366×900 trên /app/cabin…');
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.grantPermissions(['microphone'], { origin: APP_URL });
  await devLogin(ctx, 'user-desktop@localhost');

  const page = await ctx.newPage();
  const errors = attachErrorCollector(page, 'desktop');

  await mockPost('/__mock/config', {
    scenario: 'normal',
    balanceMicro: 300000,
    billingMs: 1800,
    stepMs: 280,
    reconnectMs: 1700,
    lowBalanceMs: 0,
    exhaustMs: 0,
    enabled: true,
    resetStats: true,
  });

  await page.goto(`${APP_URL}/app/cabin`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Dịch Cabin trực tiếp' }).waitFor({ state: 'visible' });
  await page.getByRole('radio', { name: 'Âm thanh tab' }).waitFor({ state: 'visible' });
  await page.locator('header nav a[href="/app/cabin"]').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(SHOTS_DIR, '01-desktop-ready.png'), fullPage: false });

  // Bắt đầu phiên dịch
  await page.getByTestId('cabin-toggle-btn').click();
  await page.waitForSelector('[data-testid="cabin-status"][data-status="running"]', { timeout: 10000 });

  // Đợi chữ gốc và chữ dịch xuất hiện
  const srcPane = page.getByTestId('cabin-source-pane');
  const dstPane = page.getByTestId('cabin-translated-pane');
  await srcPane.locator('p').first().waitFor({ state: 'visible', timeout: 8000 });
  await dstPane.locator('p').first().waitFor({ state: 'visible', timeout: 8000 });

  // Xác nhận trạng thái reconnecting rồi resumed
  await page.getByTestId('cabin-reconnecting-banner').waitFor({ state: 'visible', timeout: 8000 });
  await page.screenshot({ path: path.join(SHOTS_DIR, '02-desktop-reconnecting.png'), fullPage: false });
  await page.waitForSelector('[data-testid="cabin-status"][data-status="running"]', { timeout: 8000 });

  // Đợi ít nhất 1 đoạn final=true
  await dstPane.locator('p[data-final="true"]').first().waitFor({ state: 'visible', timeout: 8000 });

  // Kiểm tra AudioWorklet đã gửi ít nhất một vài khung PCM16 lên mock
  const healthAfterAudio = await mockHealth();
  assert.ok(healthAfterAudio.audioFramesReceived > 0, `Mock chưa nhận khung audio nào (${healthAfterAudio.audioFramesReceived})`);

  // Mở chế độ phụ đề toàn màn hình rồi thoát
  await page.getByRole('button', { name: /Phụ đề toàn màn hình/i }).click();
  await page.getByTestId('cabin-fullscreen').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(SHOTS_DIR, '03-desktop-fullscreen.png'), fullPage: false });
  await page.getByTestId('cabin-fullscreen').getByRole('button', { name: 'Thoát' }).click();
  await page.getByTestId('cabin-fullscreen').waitFor({ state: 'hidden' });

  // Dừng phiên
  await page.getByTestId('cabin-toggle-btn').click();
  await page.waitForSelector('[data-testid="cabin-status"][data-status="idle"]', { timeout: 8000 });

  // Xác nhận bản ghi đã lưu vào lịch sử IndexedDB và tải được .md / .txt
  const historyList = page.getByTestId('cabin-history-list');
  await historyList.locator('li').first().waitFor({ state: 'visible', timeout: 8000 });

  const [mdDownload] = await Promise.all([
    page.waitForEvent('download'),
    historyList.getByTestId('cabin-download-md').first().click(),
  ]);
  const mdFile = await readDownloadContent(mdDownload);
  assert.ok(mdFile.filename.endsWith('.md'), `Tên file phải là .md: ${mdFile.filename}`);
  assert.ok(mdFile.content.includes('| # | Câu gốc | Bản dịch |'), 'File .md thiếu bảng hai cột');
  assert.ok(mdFile.content.includes('Good morning everyone'), 'File .md thiếu nội dung bản dịch');

  const [txtDownload] = await Promise.all([
    page.waitForEvent('download'),
    historyList.getByTestId('cabin-download-txt').first().click(),
  ]);
  const txtFile = await readDownloadContent(txtDownload);
  assert.ok(txtFile.filename.endsWith('.txt'), `Tên file phải là .txt: ${txtFile.filename}`);
  assert.ok(txtFile.content.includes('BẢN GHI DỊCH CABIN'), 'File .txt thiếu tiêu đề');

  await page.screenshot({ path: path.join(SHOTS_DIR, '04-desktop-history.png'), fullPage: true });

  // Kiểm tra kịch bản sắp hết tiền + hết tiền (insufficient_credit)
  console.log('3) Kiểm tra kịch bản low_balance → insufficient_credit…');
  await mockPost('/__mock/config', {
    scenario: 'insufficient_credit',
    balanceMicro: 80000,
    billingMs: 1200,
    stepMs: 250,
    reconnectMs: 0,
    lowBalanceMs: 700,
    exhaustMs: 1900,
    enabled: true,
  });

  await page.getByTestId('cabin-toggle-btn').click();
  await page.getByTestId('cabin-low-balance-banner').waitFor({ state: 'visible', timeout: 8000 });
  await page.getByTestId('cabin-out-of-credit-banner').waitFor({ state: 'visible', timeout: 8000 });
  await page.waitForSelector('[data-testid="cabin-status"][data-status="idle"]', { timeout: 8000 });
  await page.getByTestId('cabin-out-of-credit-banner').locator('a[href="/app/billing"]').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(SHOTS_DIR, '05-desktop-out-of-credit.png'), fullPage: false });

  assert.strictEqual(errors.length, 0, `Lỗi console/page desktop: ${errors.join(' | ')}`);
  await ctx.close();
}

async function runAdminFlow(browser) {
  console.log('4) Kiểm tra tab Quản trị /admin → Cabin…');
  await mockPost('/__mock/config', {
    scenario: 'normal',
    balanceMicro: 250000,
    reconnectMs: 0,
    lowBalanceMs: 0,
    exhaustMs: 0,
    enabled: true,
    seedActive: true,
  });

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await devLogin(ctx, 'admin@localhost');
  const page = await ctx.newPage();
  const errors = attachErrorCollector(page, 'admin');

  page.on('dialog', (d) => d.accept());

  await page.goto(`${APP_URL}/admin`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Cabin' }).click();
  await page.getByTestId('admin-cabin-tab').waitFor({ state: 'visible', timeout: 10000 });

  // Hiện bảng model Live và phiên đang chạy
  await page.getByText('google/gemini-4-live-translate').first().waitFor({ state: 'visible', timeout: 8000 });
  await page.getByTestId('admin-stop-session-cab_live_demo').waitFor({ state: 'visible', timeout: 8000 });
  await page.screenshot({ path: path.join(SHOTS_DIR, '06-admin-cabin.png'), fullPage: true });

  // Sửa & lưu settings
  const maxMinInput = page.getByLabel('Thời lượng tối đa / phiên (phút)');
  await maxMinInput.fill('45');
  await page.getByRole('button', { name: 'Lưu cài đặt Cabin' }).click();
  await page.getByText('Đã lưu cài đặt Dịch Cabin.').waitFor({ state: 'visible', timeout: 8000 });

  // Dừng phiên đang chạy từ quản trị
  await page.getByTestId('admin-stop-session-cab_live_demo').click();
  await page.getByTestId('admin-stop-session-cab_live_demo').waitFor({ state: 'hidden', timeout: 8000 });

  assert.strictEqual(errors.length, 0, `Lỗi console/page admin: ${errors.join(' | ')}`);
  await ctx.close();
}

async function runMobileFlow(browser) {
  console.log('5) Kiểm tra luồng Điện thoại (iPhone 13 · 390×844)…');
  const iphone = devices['iPhone 13'];
  // Chromium dùng webkit profile trong devices['iPhone 13'] có thể chứa defaultBrowserType; tách các trường viewport/UA.
  const ctx = await browser.newContext({
    viewport: iphone.viewport,
    userAgent: iphone.userAgent,
    deviceScaleFactor: iphone.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  });
  await ctx.grantPermissions(['microphone'], { origin: APP_URL });
  await devLogin(ctx, 'user-mobile@localhost');

  const page = await ctx.newPage();
  const errors = attachErrorCollector(page, 'mobile');

  await mockPost('/__mock/config', {
    scenario: 'normal',
    balanceMicro: 250000,
    billingMs: 2000,
    stepMs: 280,
    reconnectMs: 1600,
    lowBalanceMs: 0,
    exhaustMs: 0,
    enabled: true,
  });

  await page.goto(`${APP_URL}/app/cabin`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Dịch Cabin trực tiếp' }).waitFor({ state: 'visible' });

  // Trên điện thoại: không có nút radio "Âm thanh tab"
  const tabRadioCount = await page.getByRole('radio', { name: 'Âm thanh tab' }).count();
  assert.strictEqual(tabRadioCount, 0, 'Trên điện thoại không được hiện lựa chọn Âm thanh tab');

  // Thanh điều hướng dưới cùng có mục Cabin
  await page.locator('nav[aria-label="Điều hướng chính"] a[href="/app/cabin"]').waitFor({ state: 'visible' });

  // Không bị tràn ngang màn hình
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflowX <= 2, `Trang điện thoại bị tràn ngang ${overflowX}px`);

  // Bắt đầu dịch → chữ chạy → reconnecting → resumed → dừng
  await page.getByTestId('cabin-toggle-btn').click();
  await page.waitForSelector('[data-testid="cabin-status"][data-status="running"]', { timeout: 10000 });

  const mobilePane = page.getByTestId('cabin-mobile-pane');
  await mobilePane.locator('p').first().waitFor({ state: 'visible', timeout: 8000 });
  await page.screenshot({ path: path.join(SHOTS_DIR, '07-mobile-running.png'), fullPage: false });

  await page.getByTestId('cabin-reconnecting-banner').waitFor({ state: 'visible', timeout: 8000 });
  await page.waitForSelector('[data-testid="cabin-status"][data-status="running"]', { timeout: 8000 });

  // Kiểm tra chuyển tab trên mobile
  await page.getByRole('tab', { name: 'Bản dịch' }).click();
  await page.getByRole('tab', { name: 'Câu gốc' }).click();
  await page.getByRole('tab', { name: 'Cả hai' }).click();

  // Dừng phiên → lưu lịch sử → tải .md
  await page.getByTestId('cabin-toggle-btn').click();
  await page.waitForSelector('[data-testid="cabin-status"][data-status="idle"]', { timeout: 8000 });

  const historyList = page.getByTestId('cabin-history-list');
  await historyList.locator('li').first().waitFor({ state: 'visible', timeout: 8000 });

  const [mdDownload] = await Promise.all([
    page.waitForEvent('download'),
    historyList.getByTestId('cabin-download-md').first().click(),
  ]);
  const mdFile = await readDownloadContent(mdDownload);
  assert.ok(mdFile.filename.endsWith('.md') && mdFile.content.includes('| # | Câu gốc | Bản dịch |'));
  await page.screenshot({ path: path.join(SHOTS_DIR, '08-mobile-history.png'), fullPage: true });

  assert.strictEqual(errors.length, 0, `Lỗi console/page mobile: ${errors.join(' | ')}`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
    ],
  });
  try {
    await runDesktopFlow(browser);
    await runAdminFlow(browser);
    await runMobileFlow(browser);
    console.log('✅ Tất cả kiểm thử Playwright (Desktop, Admin, Điện thoại) đều đạt, 0 lỗi console.');
    console.log(`📸 Ảnh chụp màn hình đã lưu tại: ${SHOTS_DIR}`);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Kiểm thử thất bại:', err);
  process.exit(1);
});

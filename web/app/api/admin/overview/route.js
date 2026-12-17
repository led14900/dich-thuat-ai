import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { cheapestModelPromo } from '@/server/billing';

export const dynamic = 'force-dynamic';

/**
 * Số liệu tổng quan cho tab Cài đặt của trang Quản trị: người dùng, job, nạp tiền, model,
 * khoá API và cấu hình SePay. Chỉ đọc; khoá API chỉ báo "đã đặt", không bao giờ trả giá trị.
 */
export const GET = handler(async () => {
  await requireAdmin();
  const d = getDb();
  const one = (sql, ...p) => d.prepare(sql).get(...p) || {};

  const users = one(`SELECT COUNT(*) AS total,
      SUM(created_at >= datetime('now', '-7 days')) AS week,
      SUM(is_blocked) AS blocked,
      COALESCE(SUM(balance_micro), 0) AS balance
    FROM users`);
  const jobs = one(`SELECT
      SUM(status IN ('queued', 'running')) AS active,
      SUM(created_at >= datetime('now', 'start of day')) AS today,
      SUM(created_at >= datetime('now', '-30 days')) AS month,
      COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-30 days') THEN cost_micro END), 0) AS month_cost,
      COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-30 days') THEN units_done END), 0) AS month_units
    FROM jobs`);
  const pay = one(`SELECT
      COALESCE(SUM(CASE WHEN status = 'matched' AND created_at >= datetime('now', '-30 days') THEN amount_vnd END), 0) AS month_vnd,
      SUM(status = 'matched' AND created_at >= datetime('now', '-30 days')) AS month_count,
      SUM(status = 'unmatched') AS unmatched
    FROM payments`);
  const models = one(`SELECT COUNT(*) AS total, SUM(enabled) AS enabled, SUM(enabled AND vision) AS vision FROM models`);

  const base = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
  const ai = { host: base ? safeHost(base) : '', keySet: !!process.env.AI_API_KEY, usage: null, error: '' };
  if (base && process.env.AI_API_KEY) {
    // Hết 5 giây mà proxy chưa trả lời thì bỏ qua: trang cài đặt vẫn mở được khi proxy chậm.
    try {
      const r = await fetch(`${base}/key`, {
        headers: { Authorization: `Bearer ${process.env.AI_API_KEY}` }, cache: 'no-store', signal: AbortSignal.timeout(5_000),
      });
      if (r.ok) ai.usage = pickUsage(await r.json().catch(() => null));
      else ai.error = r.status === 401 || r.status === 403 ? 'Khoá API bị từ chối (sai hoặc đã thu hồi)' : `Proxy trả lỗi ${r.status}`;
    } catch {
      ai.error = 'Không kết nối được proxy AI';
    }
  }

  const sepay = {
    webhook: !!process.env.SEPAY_WEBHOOK_KEY,
    account: !!(process.env.SEPAY_ACCOUNT_NUMBER || '').trim(),
    bank: process.env.SEPAY_BANK || '',
  };

  const n = (v) => Number(v) || 0;
  return json({
    users: { total: n(users.total), week: n(users.week), blocked: n(users.blocked), balanceMicro: n(users.balance) },
    jobs: { active: n(jobs.active), today: n(jobs.today), month: n(jobs.month), monthCostMicro: n(jobs.month_cost), monthUnits: n(jobs.month_units) },
    payments: { monthVnd: n(pay.month_vnd), monthCount: n(pay.month_count), unmatched: n(pay.unmatched) },
    models: { total: n(models.total), enabled: n(models.enabled), vision: n(models.vision), cheapest: cheapestModelPromo() },
    ai,
    sepay,
  });
});

function safeHost(u) {
  try { return new URL(u).host; } catch { return ''; }
}

/** Chỉ lấy các con số đã dùng / hạn mức, không trả nguyên phản hồi của proxy. */
function pickUsage(k) {
  const x = k?.data || k;
  if (!x || typeof x !== 'object') return null;
  const u = x.usage;
  const num = (v) => (v == null || typeof v === 'object' || !Number.isFinite(Number(v)) ? null : Number(v));
  const out = {
    todayUsd: num(u?.today?.usd), todayRequests: num(u?.today?.requests),
    monthUsd: num(u?.month?.usd), totalUsd: num(u?.total?.usd) ?? (typeof u !== 'object' ? num(u) : null),
    limitUsd: num(x.limit), remainingUsd: num(x.limit_remaining), balanceUsd: num(x.balance),
  };
  return Object.values(out).some(v => v != null) ? out : null;
}

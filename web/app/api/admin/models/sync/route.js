import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { listModels } from '@/server/billing';

export const dynamic = 'force-dynamic';

/**
 * Lấy danh sách model khoá API được dùng (GET /v1/models) và số dư khoá (GET /v1/key).
 * Model mới được thêm ở trạng thái TẮT, giá 0 — admin nhập giá rồi mới bật.
 */
/**
 * Một số proxy trả giá kèm danh sách model. Nhận vài kiểu phổ biến, quy về USD / 1M token.
 * Không nhận ra thì trả null — admin dán bảng giá tay.
 */
function priceOf(m) {
  if (!m) return null;
  const n = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
  const cands = [
    [n(m.input_price_per_m ?? m.pricing?.input_per_m), n(m.output_price_per_m ?? m.pricing?.output_per_m), 1],
    [n(m.pricing?.input ?? m.input_price ?? m.price?.input), n(m.pricing?.output ?? m.output_price ?? m.price?.output), 1],
    // Kiểu OpenRouter: USD / 1 token
    [n(m.pricing?.prompt), n(m.pricing?.completion), 1e6],
  ];
  for (const [i, o, mul] of cands) {
    if (i > 0 && o > 0) return { input: +(i * mul).toFixed(6), output: +(o * mul).toFixed(6) };
  }
  return null;
}

export const POST = handler(async () => {
  await requireAdmin();
  const base = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${process.env.AI_API_KEY}` };
  const [mr, kr] = await Promise.all([
    fetch(`${base}/models`, { headers, cache: 'no-store' }),
    fetch(`${base}/key`, { headers, cache: 'no-store' }).catch(() => null),
  ]);
  if (!mr.ok) return json({ error: `Proxy trả lỗi ${mr.status}: ${(await mr.text()).slice(0, 300)}` }, 502);
  const data = await mr.json();
  const ids = (data.data || []).map(m => m.id).filter(id => /^(google|codex)\//.test(id));
  // Bỏ model ảnh / video / nhạc / giọng nói — không dùng để dịch văn bản.
  const chatIds = ids.filter(id => !/image|banana|imagen|veo|lyria|tts|live|transcribe|embedding|music|video|audio/i.test(id));
  const ins = getDb().prepare('INSERT OR IGNORE INTO models(id, label, enabled, sort_order) VALUES (?, ?, 0, 200)');
  const setPrice = getDb().prepare('UPDATE models SET input_price_per_m = ?, output_price_per_m = ? WHERE id = ?');
  const byId = Object.fromEntries((data.data || []).map(m => [m.id, m]));
  let added = 0, priced = 0;
  for (const id of chatIds) {
    added += Number(ins.run(id, id.split('/')[1]).changes);
    const p = priceOf(byId[id]);
    if (p) { setPrice.run(p.input, p.output, id); priced++; }
  }
  let key = null;
  if (kr && kr.ok) key = await kr.json().catch(() => null);
  return json({ ok: true, added, priced, total: chatIds.length, key, models: listModels() });
});

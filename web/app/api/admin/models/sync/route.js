import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { listModels } from '@/server/billing';

export const dynamic = 'force-dynamic';

/**
 * Lấy danh sách model khoá API được dùng (GET /v1/models) và số dư khoá (GET /v1/key).
 * Model mới được thêm ở trạng thái TẮT, giá 0 — admin nhập giá rồi mới bật.
 */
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
  let added = 0;
  for (const id of chatIds) added += Number(ins.run(id, id.split('/')[1]).changes);
  let key = null;
  if (kr && kr.ok) key = await kr.json().catch(() => null);
  return json({ ok: true, added, total: chatIds.length, key, models: listModels() });
});

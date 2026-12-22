import { handler, requireAdmin, json } from '@/server/session';
import { getDb, tx } from '@/server/db';
import { pickUsage } from '@/server/admin';
import { deletedModelIds } from '@/server/billing';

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
    if (!(i > 0 && o > 0) || !Number.isFinite(i) || !Number.isFinite(o)) continue;
    // Kiểu "USD / 1M token" mà số nhỏ bất thường thường là giá theo 1 token gắn nhầm tên trường:
    // điền vào sẽ rẻ đi cả triệu lần. Bỏ qua để admin nhập tay.
    if (mul === 1 && (i < 0.001 || o < 0.001)) continue;
    const input = +(i * mul).toFixed(6);
    const output = +(o * mul).toFixed(6);
    // Làm tròn mà ra 0 thì coi như không đọc được giá.
    if (input > 0 && output > 0) return { input, output };
  }
  return null;
}

export const POST = handler(async () => {
  await requireAdmin();
  const base = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
  if (!base || !process.env.AI_API_KEY) return json({ error: 'Chưa cấu hình AI_BASE_URL hoặc AI_API_KEY' }, 400);
  const headers = { Authorization: `Bearer ${process.env.AI_API_KEY}` };
  let mr, kr;
  try {
    [mr, kr] = await Promise.all([
      fetch(`${base}/models`, { headers, cache: 'no-store', signal: AbortSignal.timeout(15_000) }),
      fetch(`${base}/key`, { headers, cache: 'no-store', signal: AbortSignal.timeout(15_000) }).catch(() => null),
    ]);
  } catch {
    return json({ error: 'Không kết nối được proxy AI' }, 502);
  }
  // Không chép thân lỗi của proxy ra trình duyệt (có thể chứa thông tin nội bộ của proxy).
  if (!mr.ok) return json({ error: `Proxy AI trả lỗi ${mr.status}` }, 502);
  let data;
  try {
    data = await mr.json();
  } catch {
    // Proxy/CDN trả trang HTML lỗi kèm mã 200: báo lỗi proxy, không phải lỗi máy chủ của site.
    return json({ error: 'Proxy AI trả về dữ liệu không đọc được' }, 502);
  }
  if (!Array.isArray(data?.data)) return json({ error: 'Proxy AI trả về danh sách model sai định dạng' }, 502);
  const list = data.data.filter(m => typeof m?.id === 'string');
  const ids = list.map(m => m.id).filter(id => /^(google|codex)\//.test(id));
  // Bỏ model ảnh / video / nhạc / giọng nói — không dùng để dịch văn bản.
  const chatIds = ids.filter(id => !/image|banana|imagen|veo|lyria|tts|live|transcribe|embedding|music|video|audio/i.test(id));
  const ins = getDb().prepare('INSERT OR IGNORE INTO models(id, label, enabled, sort_order) VALUES (?, ?, 0, 200)');
  // Chỉ tự điền giá cho model chưa có giá và đang tắt. Giá admin đã nhập / model đang bật thì giữ nguyên:
  // giá đọc từ proxy có thể sai đơn vị, admin kiểm tra rồi mới bật.
  const setPrice = getDb().prepare(
    `UPDATE models SET input_price_per_m = ?, output_price_per_m = ?
     WHERE id = ? AND enabled = 0 AND input_price_per_m = 0 AND output_price_per_m = 0`
  );
  const byId = Object.fromEntries(list.map(m => [m.id, m]));
  let added = 0, priced = 0, addedUnpriced = 0, skippedDeleted = 0;
  // Một transaction: lỗi giữa chừng không để lại danh sách thêm dở.
  tx((d) => {
    // Model admin đã xoá thì không thêm lại; muốn dùng lại thì thêm tay ở bảng model.
    const deleted = new Set(deletedModelIds(d));
    for (const id of chatIds) {
      if (deleted.has(id)) { skippedDeleted++; continue; }
      const isNew = Number(ins.run(id, id.split('/')[1]).changes) > 0;
      const p = priceOf(byId[id]);
      const gotPrice = p ? Number(setPrice.run(p.input, p.output, id).changes) > 0 : false;
      if (isNew) added++;
      if (gotPrice) priced++;
      // Đếm riêng model MỚI chưa có giá: priced còn tính cả model cũ đang tắt vừa được điền giá.
      if (isNew && !gotPrice) addedUnpriced++;
    }
  });
  // Chỉ trả các con số hạn mức / đã dùng, không trả nguyên phản hồi /key của proxy về trình duyệt.
  let key = null;
  if (kr && kr.ok) key = pickUsage(await kr.json().catch(() => null));
  return json({ ok: true, added, priced, addedUnpriced, skippedDeleted, total: chatIds.length, key });
});

import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { listModels } from '@/server/billing';

export const dynamic = 'force-dynamic';

/**
 * Dán bảng giá hàng loạt. Mỗi dòng: model_id  giá_vào  giá_ra  (USD / 1M token),
 * ngăn cách bằng dấu cách, tab, | hoặc dấu phẩy — dán thẳng từ bảng web/Excel.
 * Số dùng dấu chấm thập phân ("$0.30" cũng được). Model chưa có sẽ được thêm.
 * Không tự bật/tắt model: giữ trạng thái hiện tại, trừ khi tick "bật".
 */
export const POST = handler(async (req) => {
  await requireAdmin();
  const { text, enable } = await req.json();
  const d = getDb();
  const ok = [], bad = [];
  const up = d.prepare(
    `INSERT INTO models(id, label, input_price_per_m, output_price_per_m, enabled, sort_order)
     VALUES (?, ?, ?, ?, ?, 200)
     ON CONFLICT(id) DO UPDATE SET input_price_per_m = excluded.input_price_per_m,
       output_price_per_m = excluded.output_price_per_m,
       enabled = CASE WHEN ? THEN 1 ELSE models.enabled END`
  );
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const id = (line.match(/[a-z0-9]+\/[\w.\-:()]+/i) || [])[0];
    const nums = line.replace(id || '', ' ').match(/\d+(?:\.\d+)?/g) || [];
    const [inP, outP] = nums.map(Number);
    if (!id || !(inP > 0) || !(outP > 0)) { bad.push(line); continue; }
    up.run(id, id.split('/')[1], inP, outP, enable ? 1 : 0, enable ? 1 : 0);
    ok.push(id);
  }
  return json({ ok: true, updated: ok, skipped: bad, models: listModels() });
});

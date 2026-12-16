import { json } from '@/server/session';
import { listModels, estimateMicro } from '@/server/billing';

export const dynamic = 'force-dynamic';

export async function GET() {
  const models = listModels({ enabledOnly: true }).map(m => ({
    id: m.id, label: m.label, description: m.description, vision: !!m.vision,
    input_price_per_m: m.input_price_per_m, output_price_per_m: m.output_price_per_m,
    // Model không đọc được ảnh thì không dịch được PDF: không báo giá theo trang.
    page_estimate_micro: m.vision ? estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }) : null,
  }));
  return json({ models });
}

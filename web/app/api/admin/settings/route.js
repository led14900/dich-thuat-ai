import { handler, requireAdmin, json } from '@/server/session';
import { getDb, setSetting, tx } from '@/server/db';
import { getModel } from '@/server/billing';

export const dynamic = 'force-dynamic';
// Giá trị nhỏ nhất của từng cài đặt. Chỉ credit tặng và mức nạp tối thiểu được để 0;
// các mục khác nơi dùng coi 0 là "chưa đặt" và tự lấy mặc định, nên không cho lưu 0.
const MIN = {
  signup_bonus_micro: 0,
  vnd_per_credit: 1,
  max_upload_mb: 1,
  max_pdf_pages: 1,
  topup_min_vnd: 0,
  market_vnd_per_usd: 1,
  result_ttl_hours: 1,
  video_max_minutes: 1,
  video_max_upload_mb: 1,
  video_part_seconds: 60,
  video_result_ttl_hours: 1,
  video_separation: 0,
  video_vieneu: 0,
  video_vieneu_respell: 0,
  video_vieneu_clone: 0,
};
// Giá trị lớn nhất (nếu có).
const MAX = { video_part_seconds: 600, video_result_ttl_hours: 24, video_separation: 1, video_vieneu: 1, video_vieneu_respell: 1, video_vieneu_clone: 1 };
// Thuyết minh video: giá (USD / 1M token), token âm thanh mỗi giây, hệ số markup — số thực; 0 chỉ được ở ô giá.
const DECIMAL = {
  video_transcribe_input_price_per_m: 0,
  video_transcribe_output_price_per_m: 0,
  video_tts_input_price_per_m: 0,
  video_tts_output_price_per_m: 0,
  video_audio_tokens_per_sec: 1,
  video_markup: 0.01,
};
const MODEL_KEYS = ['video_text_model', 'video_transcribe_model', 'video_tts_model'];

export const GET = handler(async () => {
  await requireAdmin();
  const rows = getDb().prepare('SELECT key, value FROM settings').all();
  return json({ settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
});

export const POST = handler(async (req) => {
  await requireAdmin();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  // Kiểm tra hết rồi mới ghi, ghi tất cả trong một transaction: không lưu dở một nửa.
  const changes = [];
  for (const [k, min] of Object.entries(MIN)) {
    if (body[k] === undefined) continue;
    // Number('') / Number(null) / Number(false) đều ra 0, Number(true) ra 1: ô bị xoá trống không được lặng lẽ lưu thành 0.
    const v = body[k];
    if (v === null || typeof v === 'boolean' || (typeof v === 'string' && !v.trim()) || (typeof v !== 'string' && typeof v !== 'number')) {
      return json({ error: `Giá trị ${k} không hợp lệ (tối thiểu ${min})` }, 400);
    }
    const n = Math.round(Number(v));
    if (!Number.isSafeInteger(n) || n < min) return json({ error: `Giá trị ${k} không hợp lệ (tối thiểu ${min})` }, 400);
    if (MAX[k] && n > MAX[k]) return json({ error: `Giá trị ${k} không hợp lệ (tối đa ${MAX[k]})` }, 400);
    changes.push([k, n]);
  }
  for (const [k, min] of Object.entries(DECIMAL)) {
    if (body[k] === undefined) continue;
    const v = body[k];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.trim().replace(',', '.')) : NaN;
    if (!Number.isFinite(n) || n < min || n > 1e6) return json({ error: `Giá trị ${k} không hợp lệ (tối thiểu ${min})` }, 400);
    changes.push([k, n]);
  }
  for (const k of MODEL_KEYS) {
    if (body[k] === undefined) continue;
    const v = typeof body[k] === 'string' ? body[k].trim() : '';
    if (!/^[\w-]+\/[\w.:-]+$/.test(v)) return json({ error: `Model ${k} không hợp lệ` }, 400);
    // Model dịch lấy giá từ bảng models: phải có sẵn và có giá.
    if (k === 'video_text_model') {
      const m = getModel(v);
      if (!m || !(m.input_price_per_m > 0) || !(m.output_price_per_m > 0)) {
        return json({ error: `Model dịch ${v} chưa có trong mục Model & giá hoặc chưa có giá.` }, 400);
      }
    }
    changes.push([k, v]);
  }
  tx(() => { for (const [k, n] of changes) setSetting(k, n); });
  return json({ ok: true });
});

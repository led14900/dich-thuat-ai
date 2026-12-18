/**
 * delta.js — tham số "chỉ gửi phần thay đổi" cho trang job (đang dịch hỏi liên tục):
 *  - known: danh sách trang đã có bản dịch ở trình duyệt, dạng khoảng "0-9,12" (api/jobs/[id]).
 *    Trình duyệt tạo chuỗi này bằng components/jobDelta.js.
 *  - have:  phần chữ hiện dần trình duyệt đang có, "idx.live_id.độ_dài" (api/jobs/[id]/live).
 * Tham số hỏng hay quá dài thì bỏ qua: trả bản đầy đủ như trước, không báo lỗi.
 */

/**
 * "0-3,7" → Set {0,1,2,3,7}; giới hạn để chuỗi lạ không làm máy chủ dựng tập khổng lồ.
 * max: số trang của job (chỉ số hợp lệ 0..max-1). Tổng số bước lặp bị chặn theo max, nên chuỗi lặp lại
 * cùng một khoảng lớn nhiều lần ("0-99998,0-99998,…") không thể giữ event loop hàng giây.
 */
function parseIdxRanges(s, max = 100_000) {
  const out = new Set();
  if (!s || typeof s !== 'string' || s.length > 20_000) return out;
  max = Math.max(0, Math.min(100_000, Math.floor(Number(max) || 0)));
  if (max === 0) return out;
  let budget = max * 2;
  for (const part of s.split(',')) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = Math.min(m[2] === undefined ? a : Number(m[2]), max - 1);
    if (b < a) continue;
    for (let i = a; i <= b; i++) {
      if (--budget < 0) return out;
      out.add(i);
    }
  }
  return out;
}

/** "3.abc123.120,4.def.0" → Map idx → { id, len }. */
function parseHave(s) {
  const out = new Map();
  if (!s || typeof s !== 'string' || s.length > 2000) return out;
  for (const part of s.split(',').slice(0, 64)) {
    const m = /^(\d{1,6})\.([a-z0-9]{1,40})\.(\d{1,9})$/i.exec(part.trim());
    if (m) out.set(Number(m[1]), { id: m[2], len: Number(m[3]) });
  }
  return out;
}

/**
 * Phần chữ hiện dần cần gửi cho một trang đang chạy. Chữ chỉ được nối thêm trong cùng một lượt ghi
 * (worker liveWriter), nên trình duyệt đã có `len` ký tự của đúng lượt đó thì chỉ cần phần sau.
 * live_from > 0: trình duyệt ghép chữ đã có (cắt tới live_from) với live_text.
 */
function liveDelta(row, have) {
  const text = row.live_text || '';
  const h = have.get(row.idx);
  if (h && row.live_id && h.id === row.live_id && h.len > 0 && h.len <= text.length) {
    return { idx: row.idx, live_stage: row.live_stage, live_id: row.live_id, live_from: h.len, live_text: text.slice(h.len) };
  }
  return { idx: row.idx, live_stage: row.live_stage, live_id: row.live_id || null, live_text: row.live_text };
}

module.exports = { parseIdxRanges, parseHave, liveDelta };

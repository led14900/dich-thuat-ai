/**
 * Ghép phần thay đổi mà máy chủ gửi về với dữ liệu trang job đang có (xem server/delta.js).
 * Dùng ở JobView: đang dịch thì chỉ tải trang mới xong và phần chữ hiện dần mới, không tải lại cả tài liệu.
 */

/** [0,1,2,3,7] → "0-3,7" (cùng định dạng server/delta.parseIdxRanges đọc). */
export function formatIdxRanges(list) {
  const xs = [...new Set(list)].filter(Number.isInteger).sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < xs.length; i++) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    parts.push(i === j ? String(xs[i]) : `${xs[i]}-${xs[j]}`);
    i = j;
  }
  return parts.join(',');
}

/** Các trang đã xong mà trình duyệt đang giữ bản dịch: gửi kèm để máy chủ khỏi gửi lại. */
export function knownDone(units) {
  return formatIdxRanges((units || []).filter(u => u.status === 'done').map(u => u.idx));
}

/**
 * Trang có same: 1 lấy markdown/sections_json từ bản đang có. Trả null nếu thiếu bản cũ cho trang nào đó
 * (VD vừa xoá bản lưu): khi đó gọi lại không kèm known để lấy bản đầy đủ.
 */
export function mergeUnits(prevUnits, units) {
  if (!units.some(u => u.same)) return units;
  const prev = new Map((prevUnits || []).map(u => [u.idx, u]));
  const out = [];
  for (const u of units) {
    if (!u.same) { out.push(u); continue; }
    const p = prev.get(u.idx);
    if (!p || p.status !== 'done') return null;
    const { same, ...rest } = u;
    out.push({ ...rest, markdown: p.markdown, sections_json: p.sections_json });
  }
  return out;
}

/** Tham số have cho /live: "idx.live_id.độ_dài" của các trang đang hiện dần. */
export function liveHave(texts) {
  return [...texts].filter(([, t]) => t.id && t.text).map(([idx, t]) => `${idx}.${t.id}.${t.text.length}`).join(',');
}

/**
 * Ghép chữ hiện dần: live_from > 0 nghĩa là máy chủ chỉ gửi phần sau live_from ký tự đã có.
 * Trả { running, texts } với texts là Map idx → { id, text } để tạo have cho lần hỏi sau.
 */
export function mergeLive(texts, running) {
  const next = new Map();
  const out = (running || []).map((u) => {
    let text = u.live_text || '';
    const from = Number(u.live_from) || 0;
    if (from > 0) {
      const p = texts.get(u.idx);
      // Không khớp lượt ghi (hiếm): hiện phần vừa nhận, lần sau không gửi have để lấy lại cả chữ.
      if (!p || p.id !== u.live_id || p.text.length < from) return { ...u, live_text: text };
      text = p.text.slice(0, from) + text;
    }
    if (u.live_id) next.set(u.idx, { id: u.live_id, text });
    return { ...u, live_text: text };
  });
  return { running: out, texts: next };
}

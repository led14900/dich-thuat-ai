/** Bảng thuật ngữ khách nhập trong form dịch: mỗi dòng "từ gốc = từ dịch". */
const MAX_PAIRS = 30;
const MAX_TERM = 80;

/** Trả { pairs, error }. Giới hạn chặt vì các cặp khớp đi kèm prompt của mỗi trang. */
function parseGlossary(text) {
  const pairs = [];
  const seen = new Set();
  for (const raw of String(text || '').slice(0, 10_000).split(/\r?\n/)) {
    const line = raw.replace(/[\s"\u0000]+/g, ' ').trim();
    if (!line) continue;
    const at = line.search(/=|→/);
    const from = at < 0 ? '' : line.slice(0, at).trim();
    const to = at < 0 ? '' : line.slice(at + 1).trim();
    if (!from || !to) return { error: `Dòng thuật ngữ "${line.slice(0, 40)}" cần có dạng: từ gốc = từ dịch.` };
    if (from.length > MAX_TERM || to.length > MAX_TERM) return { error: `Mỗi thuật ngữ tối đa ${MAX_TERM} ký tự.` };
    const key = from.normalize('NFC').toLowerCase();
    if (seen.has(key)) return { error: `Thuật ngữ "${from}" bị nhập hai lần.` };
    seen.add(key);
    pairs.push([from, to]);
    if (pairs.length > MAX_PAIRS) return { error: `Bảng thuật ngữ tối đa ${MAX_PAIRS} cặp.` };
  }
  return { pairs };
}

module.exports = { parseGlossary, MAX_PAIRS };

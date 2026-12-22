/**
 * Đọc cỡ tài liệu ngay trong trình duyệt để ước tính giá trước khi tải lên. Chỉ để hiển thị: máy chủ đếm lại và
 * báo giá chính thức (server/ingest.js). Không đọc được thì trả null, form hiện giá mỗi trang.
 */
const latin1 = (buf) => new TextDecoder('latin1').decode(buf);

async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return latin1(await new Response(s).arrayBuffer());
}

/** Các đối tượng của PDF: dạng thường (… obj … endobj) và dạng nén trong object stream (PDF 1.5 trở lên). */
async function* pdfObjects(buf) {
  const s = latin1(buf);
  for (let at = 0; ;) {
    const end = s.indexOf('endobj', at);
    if (end < 0) return;
    const start = Math.max(at, s.lastIndexOf('obj', end - 1) + 3);
    const stream = s.indexOf('stream', at);
    const dict = s.slice(at, stream > 0 && stream < end ? stream : end);
    if (/\/Type\s*\/ObjStm\b/.test(dict) && stream > 0 && stream < end) {
      const from = stream + (s[stream + 6] === '\r' ? 8 : 7);
      const len = Number(/\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)?.[1]) || 0;
      const to = len || s.lastIndexOf('endstream', end) - from;
      const n = Number(/\/N\s+(\d+)/.exec(dict)?.[1]) || 0;
      const first = Number(/\/First\s+(\d+)/.exec(dict)?.[1]) || 0;
      try {
        const body = await inflate(new Uint8Array(buf, from, to));
        const head = body.slice(0, first).trim().split(/\s+/).map(Number);
        for (let i = 0; i < n; i++) yield body.slice(first + head[i * 2 + 1], i + 1 < n ? first + head[i * 2 + 3] : undefined);
      } catch { /* luồng mã hoá hay hỏng: bỏ qua */ }
    } else if (stream < 0 || stream > end) yield s.slice(start, end);
    at = end + 6;
  }
}

/** Số trang PDF: /Count lớn nhất của các nút /Pages (nút gốc đếm cả tài liệu). null nếu không đọc được. */
export async function pdfPages(buf) {
  let count = 0;
  for await (const o of pdfObjects(buf)) {
    if (!/\/Type\s*\/Pages\b/.test(o)) continue;
    count = Math.max(count, Number(/\/Count\s+(\d+)/.exec(o)?.[1]) || 0);
  }
  return count || null;
}

/** { kind, units, chars } như máy chủ dùng để ước tính, hoặc null (Word, file lạ). */
export async function docSizeOf(file) {
  try {
    if (/\.(jpe?g|png|webp)$/i.test(file.name)) return { kind: 'image', units: 1 };
    if (/\.pdf$/i.test(file.name)) {
      const units = await pdfPages(await file.arrayBuffer());
      return units ? { kind: 'pdf', units } : null;
    }
    if (/\.(txt|md)$/i.test(file.name)) return textSizeOf(await file.text());
  } catch { /* trình duyệt cũ hoặc file không đọc được */ }
  return null;
}

export function textSizeOf(text) {
  const chars = text.trim().length;
  return chars > 1 ? { kind: 'text', chars, units: Math.ceil(chars / 4000) } : null;
}

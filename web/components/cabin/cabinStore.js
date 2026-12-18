'use client';
/**
 * Lưu lịch sử các phiên Dịch Cabin trong IndexedDB RIÊNG của trình duyệt:
 * database "dichai-cabin-u<userId>" (tách biệt hoàn toàn với localDocs.js).
 * Máy chủ không lưu lời nói của người dùng; toàn bộ bản ghi nằm trên máy bạn.
 */
import { credit } from '@/components/format';
import { formatDuration, langLabel, sourceLabel, endReasonInfo } from './cabinApi';

const STORE = 'sessions';

function openDb(userId) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('Trình duyệt không hỗ trợ lưu lịch sử (IndexedDB).'));
    }
    if (userId === null || userId === undefined || userId === '') {
      return reject(new Error('Thiếu mã tài khoản, hãy tải lại trang.'));
    }
    const req = indexedDB.open(`dichai-cabin-u${userId}`, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id' });
        os.createIndex('started_at', 'started_at', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('Không mở được bộ nhớ lịch sử Cabin.'));
    req.onblocked = () => reject(new Error('Bộ nhớ trình duyệt đang bị tab khác giữ, hãy đóng bớt tab rồi thử lại.'));
  });
}

async function runTx(userId, mode, fn) {
  const db = await openDb(userId);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      const fail = (ev) => reject(ev?.target?.error || req?.error || tx.error || new Error('Không ghi được lịch sử vào trình duyệt.'));
      tx.onerror = fail;
      tx.onabort = fail;
    });
  } finally {
    db.close();
  }
}

export async function saveCabinSession(userId, session) {
  if (!session?.id) throw new Error('Thiếu mã phiên để lưu.');
  return runTx(userId, 'readwrite', (s) => s.put(session));
}

export async function listCabinSessions(userId) {
  const all = await runTx(userId, 'readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
}

export async function getCabinSession(userId, id) {
  return runTx(userId, 'readonly', (s) => s.get(id));
}

export async function deleteCabinSession(userId, id) {
  return runTx(userId, 'readwrite', (s) => s.delete(id));
}

export async function clearCabinSessions(userId) {
  return runTx(userId, 'readwrite', (s) => s.clear());
}

function escapeMdCell(text) {
  return String(text || '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br>')
    .trim();
}

function formatDateVi(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

/** Xuất phiên dịch ra Markdown với bảng hai cột Câu gốc | Bản dịch. */
export function buildSessionMarkdown(session) {
  const lang = session.target_lang_label || langLabel(session.target_lang);
  const [reasonText] = endReasonInfo(session.end_reason);
  const lines = [
    `# Bản ghi Dịch Cabin – ${lang}`,
    '',
    `- **Thời gian:** ${formatDateVi(session.started_at)}`,
    `- **Ngôn ngữ đích:** ${lang} (\`${session.target_lang || ''}\`)`,
    `- **Nguồn âm thanh:** ${sourceLabel(session.source)}`,
    `- **Thời lượng:** ${formatDuration(session.seconds)}`,
    `- **Chi phí:** ${credit(session.charged_micro)} credit`,
    `- **Trạng thái kết thúc:** ${reasonText}`,
    '',
    '| # | Câu gốc | Bản dịch |',
    '| --- | --- | --- |',
  ];
  const pairs = session.pairs || [];
  if (pairs.length === 0) {
    lines.push('| — | _(Không có nội dung)_ | _(Không có nội dung)_ |');
  } else {
    pairs.forEach((p, idx) => {
      lines.push(`| ${idx + 1} | ${escapeMdCell(p.source)} | ${escapeMdCell(p.translated)} |`);
    });
  }
  lines.push('');
  return lines.join('\n');
}

/** Xuất phiên dịch ra văn bản thuần (.txt). */
export function buildSessionText(session) {
  const lang = session.target_lang_label || langLabel(session.target_lang);
  const [reasonText] = endReasonInfo(session.end_reason);
  const lines = [
    `BẢN GHI DỊCH CABIN – ${lang}`,
    `Thời gian: ${formatDateVi(session.started_at)}`,
    `Nguồn âm thanh: ${sourceLabel(session.source)} | Thời lượng: ${formatDuration(session.seconds)} | Chi phí: ${credit(session.charged_micro)} credit | Kết thúc: ${reasonText}`,
    '='.repeat(64),
    '',
  ];
  const pairs = session.pairs || [];
  if (pairs.length === 0) {
    lines.push('(Không có nội dung)');
  } else {
    pairs.forEach((p, idx) => {
      lines.push(`[${idx + 1}]`);
      if (p.source) lines.push(`Gốc:  ${p.source}`);
      if (p.translated) lines.push(`Dịch: ${p.translated}`);
      lines.push('');
    });
  }
  return lines.join('\n');
}

export function sessionFileBase(session) {
  const d = session.started_at ? new Date(session.started_at) : new Date();
  const stamp = Number.isNaN(d.getTime())
    ? 'phien'
    : `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const lang = String(session.target_lang || 'dich').replace(/[^a-zA-Z0-9_-]/g, '');
  return `dich-cabin-${stamp}-${lang}`;
}

/** Tải nội dung chữ về máy dưới dạng file .md hoặc .txt. */
export function downloadTextFile(content, filename, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // iOS hỏi xác nhận trước khi tải: giữ link đủ lâu giống localDocs.js.
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

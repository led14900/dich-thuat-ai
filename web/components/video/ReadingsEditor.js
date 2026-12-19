'use client';
import { useState } from 'react';
import { readingKey } from './lexicon';

/**
 * Bảng sửa cách đọc [{term, say}]: sửa ô "Đọc là", xoá dòng, thêm dòng (allowAdd).
 * Dùng cho bảng duyệt cách đọc của một phần và cho Từ điển cách đọc của người dùng.
 */
export default function ReadingsEditor({ uid, value, onChange, allowAdd = false, max = 500 }) {
  const [term, setTerm] = useState('');
  const [say, setSay] = useState('');
  const [note, setNote] = useState('');
  const key = term.trim() ? readingKey(term.trim()) : '';
  const exists = !!key && value.some((x) => readingKey(x.term) === key);
  const edit = (k, patch) => onChange(value.map((x, i) => (i === k ? { ...x, ...patch } : x)));
  const remove = (k) => onChange(value.filter((_, i) => i !== k));
  const add = () => {
    const t = term.trim();
    const s = say.trim();
    if (!t || !s) return;
    // Đầy: không âm thầm bỏ mục cuối, chỉ cho sửa từ đã có.
    if (!exists && value.length >= max) { setNote(`Từ điển đã đủ ${max} từ. Hãy bỏ bớt từ không dùng.`); return; }
    onChange([{ term: t, say: s }, ...value.filter((x) => readingKey(x.term) !== key)]);
    setNote(exists ? `Đã cập nhật "${t}".` : `Đã thêm "${t}".`);
    setTerm('');
    setSay('');
  };
  // Enter của bộ gõ (IME) đang ghép chữ không được tính là "Thêm".
  const onEnter = (e) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    e.preventDefault();
    add();
  };
  return (
    <div className="text-sm">
      {allowAdd && (
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor={`${uid}-t`}>Từ</label>
            <input id={`${uid}-t`} className="input" value={term} maxLength={60} placeholder="Ví dụ: iPhone"
              onChange={(e) => { setTerm(e.target.value); setNote(''); }} onKeyDown={onEnter} />
          </div>
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor={`${uid}-s`}>Đọc là</label>
            <input id={`${uid}-s`} className="input" value={say} maxLength={120} placeholder="ai phôn"
              onChange={(e) => setSay(e.target.value)} onKeyDown={onEnter} />
          </div>
          <button type="button" className="btn-ghost" onClick={add} disabled={!term.trim() || !say.trim()}>{exists ? 'Cập nhật' : 'Thêm'}</button>
          <p className="w-full text-xs text-muted empty:hidden" role="status">{note}</p>
        </div>
      )}
      {value.length > 0 ? (
        <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {value.map((x, k) => (
            <li key={x.term} className="flex items-center gap-2 px-2 py-1.5">
              <span className="w-2/5 min-w-0 break-words font-medium" title={x.term}>{x.term}</span>
              <span aria-hidden="true" className="text-muted">→</span>
              <input className="input min-w-0 flex-1 py-1" aria-label={`Cách đọc của ${x.term}`} value={x.say} maxLength={120}
                placeholder="Để trống: đọc như chữ gốc" aria-invalid={!String(x.say).trim() || undefined}
                onChange={(e) => edit(k, { say: e.target.value })} />
              <button type="button" className="rounded px-2 py-1 text-muted hover:bg-slate-100 hover:text-red-700"
                aria-label={`Bỏ ${x.term}`} title="Bỏ (đọc như chữ gốc)" onClick={() => remove(k)}>✕</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">{allowAdd ? 'Chưa có từ nào.' : 'Không còn từ nào: giọng đọc sẽ đọc đúng như phụ đề.'}</p>
      )}
    </div>
  );
}

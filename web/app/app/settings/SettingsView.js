'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { Avatar } from '@/components/AccountMenu';
import ReadingsEditor from '@/components/video/ReadingsEditor';
import { loadLexicon, saveLexicon } from '@/components/video/lexicon';
import { MIX_KEY, INSTALL_HINT_KEY } from '@/components/prefKeys';
import PageTitle from '@/components/PageTitle';
import { IconSettings } from '@/components/Icons';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const drop = (k) => { try { localStorage.removeItem(k); } catch { /* trình duyệt chặn lưu trữ */ } };
const pct = (x) => `${Math.round((Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 1) * 100)}%`;

/** Cài đặt: các tuỳ chọn lưu ở trình duyệt này (không lưu trên máy chủ). */
export default function SettingsView({ userId, name, email }) {
  const [lexicon, setLexicon] = useState(null);
  const [mix, setMix] = useState(null);
  const [hintOff, setHintOff] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    setLexicon(loadLexicon(userId));
    try { setMix(JSON.parse(read(MIX_KEY) || 'null')); } catch { setMix(null); }
    setHintOff(Number(read(INSTALL_HINT_KEY) || 0) > Date.now());
  }, [userId]);

  const changeLexicon = (list) => setLexicon(saveLexicon(userId, list));
  const clearLexicon = () => {
    if (!confirm(`Xoá cả ${lexicon.length} từ trong Từ điển cách đọc?`)) return;
    changeLexicon([]);
    setNote('Đã xoá Từ điển cách đọc.');
  };
  const resetMix = () => { drop(MIX_KEY); setMix(null); setNote('Âm lượng lồng tiếng đã về mặc định.'); };
  const showHint = () => { drop(INSTALL_HINT_KEY); setHintOff(false); setNote('Gợi ý cài ứng dụng sẽ hiện lại ở lần mở trang tới.'); };

  return (
    <main className="wrap max-w-3xl py-6 sm:py-10">
      <PageTitle Icon={IconSettings} title="Cài đặt" desc="Các tuỳ chọn dưới đây lưu trong trình duyệt này, không lưu trên máy chủ." />
      <p className="sr-only" role="status" aria-live="polite">{note}</p>
      {note && <p className="mt-4 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent-deep" aria-hidden="true">{note}</p>}

      <section className="card mt-6 p-5" aria-labelledby="st-acc">
        <h2 id="st-acc" className="font-semibold">Tài khoản</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Avatar name={name} email={email} size={44} />
          <div className="min-w-0 flex-1">
            {name && <p className="truncate font-medium">{name}</p>}
            <p className="truncate text-sm text-muted">{email}</p>
            <p className="text-xs text-muted">Đăng nhập bằng Google</p>
          </div>
          <button type="button" onClick={() => signOut({ callbackUrl: '/' })} className="btn-ghost text-red-700">Đăng xuất</button>
        </div>
        <p className="mt-3 text-sm text-muted">
          Số dư và lịch sử: <Link href="/app/billing" className="font-medium text-accent-dark underline">Credit và nạp tiền</Link>.
          Bản dịch, video trong trình duyệt: <Link href="/app/storage" className="font-medium text-accent-dark underline">Bản dịch đã lưu</Link>.
        </p>
      </section>

      <section className="card mt-4 p-5" aria-labelledby="st-lex">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="st-lex" className="font-semibold">Từ điển cách đọc {lexicon && <span className="font-normal text-muted">({lexicon.length} từ)</span>}</h2>
          {lexicon?.length > 0 && <button type="button" onClick={clearLexicon} className="btn-ghost ml-auto text-sm text-red-700">Xoá hết</button>}
        </div>
        <p className="mt-1 text-sm text-muted">
          Dùng cho Giọng Việt - VieNeu khi lồng tiếng video: từ tiếng Anh, tên riêng, viết tắt sẽ được đọc theo cách bạn ghi ở đây.
          Phụ đề vẫn giữ chữ gốc.
        </p>
        <div className="mt-3">
          {lexicon === null ? <p className="text-sm text-muted">Đang đọc…</p>
            : <ReadingsEditor uid="settings-lex" value={lexicon} onChange={changeLexicon} allowAdd />}
        </div>
      </section>

      <section className="card mt-4 p-5" aria-labelledby="st-mix">
        <h2 id="st-mix" className="font-semibold">Âm lượng khi xem lồng tiếng</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted">
            {mix ? <>Đang nhớ: lồng tiếng <b className="text-ink">{pct(mix.voice)}</b>, nhạc nền/tiếng gốc <b className="text-ink">{pct(mix.bg)}</b>.</>
              : 'Đang dùng mặc định (100%). Chỉnh bằng hai thanh kéo trên trình phát video.'}
          </p>
          {mix && <button type="button" onClick={resetMix} className="btn-ghost ml-auto text-sm">Về mặc định</button>}
        </div>
      </section>

      <section className="card mt-4 p-5" aria-labelledby="st-app">
        <h2 id="st-app" className="font-semibold">Cài ứng dụng</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted">
            {hintOff ? 'Bạn đã ẩn gợi ý cài Dịch AI lên màn hình chính.' : 'Gợi ý cài Dịch AI lên màn hình chính đang bật.'}
          </p>
          {hintOff && <button type="button" onClick={showHint} className="btn-ghost ml-auto text-sm">Hiện lại gợi ý</button>}
        </div>
      </section>
    </main>
  );
}

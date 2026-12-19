'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { BRAND } from './format';

import { INSTALL_HINT_KEY as KEY } from './prefKeys';
const SNOOZE_DAYS = 30;

/**
 * Gợi ý cài web thành ứng dụng trên màn hình chính.
 *  - Android / máy tính (Chrome, Edge): trình duyệt báo "beforeinstallprompt" → hiện nút Cài, bấm là cài.
 *  - iPhone / iPad: iOS không có sự kiện đó, phải tự vào Chia sẻ → "Thêm vào MH chính"; hiện hướng dẫn.
 * Chỉ hiện trong khu vực đã đăng nhập (/app), chưa cài, và chưa bị đóng trong 30 ngày.
 * Chỉ chặn (preventDefault) "beforeinstallprompt" ở trang có gợi ý; trang khác để trình duyệt tự hiện thanh cài đặt.
 * Khi thông báo "Trang web vừa được cập nhật" đang hiện (html[data-update-notice]) thì tạm ẩn để không chồng lên nhau.
 */
export default function InstallHint() {
  const path = usePathname() || '';
  const [mode, setMode] = useState(null); // 'prompt' | 'ios' | null
  const [iosKind, setIosKind] = useState('iphone'); // 'iphone' | 'ipad' | 'other' (Chrome/Firefox/Edge iOS) | 'inapp' (Facebook, Zalo...)
  const [evt, setEvt] = useState(null);
  const onApp = path.startsWith('/app');

  useEffect(() => {
    if (!onApp) return;
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    let until = 0;
    try { until = Number(localStorage.getItem(KEY) || 0); } catch { /* trình duyệt chặn lưu trữ */ }
    if (standalone || Date.now() < until) return;
    const onPrompt = (e) => { e.preventDefault(); setEvt(e); setMode('prompt'); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    const ua = navigator.userAgent;
    // iPadOS báo là Mac nhưng có màn hình cảm ứng.
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (ios) {
      // Vị trí nút Chia sẻ khác nhau: Safari iPhone ở thanh dưới, iPad và Chrome/Firefox/Edge iOS ở thanh trên;
      // trình duyệt nhúng trong Facebook/Zalo... không có "Thêm vào MH chính", phải mở bằng Safari trước.
      const ipad = /iPad/.test(ua) || /Macintosh/.test(ua);
      setIosKind(/FBAN|FBAV|FB_IAB|Instagram|Zalo|Line\/|Messenger|TikTok/i.test(ua) ? 'inapp'
        : /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? 'other' : ipad ? 'ipad' : 'iphone');
    }
    const t = ios ? setTimeout(() => setMode('ios'), 2500) : null;
    const onInstalled = () => setMode(null);
    window.addEventListener('appinstalled', onInstalled);
    return () => { clearTimeout(t); window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, [onApp]);

  if (!mode || !onApp) return null;
  const close = () => {
    try { localStorage.setItem(KEY, String(Date.now() + SNOOZE_DAYS * 864e5)); } catch { /* vẫn đóng */ }
    setMode(null);
  };
  const install = async () => {
    // Sự kiện cài đặt chỉ dùng được một lần: dùng xong thì ẩn gợi ý, lần sau trình duyệt sẽ báo lại.
    try { await evt.prompt(); await evt.userChoice; } catch { /* trình duyệt từ chối */ }
    setEvt(null); setMode(null);
  };

  return (
    <div role="dialog" aria-label="Cài ứng dụng" className="fade-up fixed inset-x-3 [[data-update-notice]_&]:hidden top-[calc(env(safe-area-inset-top)+0.75rem)] z-40 mx-auto max-w-md md:top-auto rounded-xl border border-line bg-white p-4 text-sm shadow-xl md:bottom-6">
      <div className="flex items-start gap-3">
        <img src="/icon-192.png" alt="" className="h-10 w-10 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Cài {BRAND} lên màn hình chính</p>
          {mode === 'ios' && iosKind === 'inapp' ? (
            <p className="mt-1 text-muted">Trình duyệt trong ứng dụng này không cài được. Mở trang bằng <b>Safari</b> (menu ⋯ → Mở bằng trình duyệt) rồi chọn <b>Chia sẻ</b> → <b>Thêm vào MH chính</b>.</p>
          ) : mode === 'ios' ? (
            <p className="mt-1 text-muted">
              Bấm nút <b>Chia sẻ</b>{' '}
              <svg viewBox="0 0 24 24" className="inline h-4 w-4 -translate-y-px text-[#0a84ff]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="biểu tượng Chia sẻ"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" /></svg>{' '}
              {iosKind === 'iphone' ? 'ở thanh dưới của Safari' : iosKind === 'ipad' ? 'ở góc trên bên phải của Safari' : 'trên thanh địa chỉ'}, rồi chọn <b>Thêm vào MH chính</b> (Add to Home Screen).
            </p>
          ) : (
            <p className="mt-1 text-muted">Mở nhanh như ứng dụng, toàn màn hình, không cần vào trình duyệt.</p>
          )}
          <div className="mt-3 flex gap-2">
            {mode === 'prompt' && <button onClick={install} className="btn-accent px-4 py-1.5">Cài</button>}
            <button onClick={close} className="btn-ghost px-4 py-1.5">{mode === 'ios' ? 'Đã hiểu' : 'Để sau'}</button>
          </div>
        </div>
        <button onClick={close} className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted hover:bg-paper" aria-label="Đóng">✕</button>
      </div>
    </div>
  );
}

import { IconTranslate, IconWallet, IconShield, IconFile, IconVideo, IconMic, IconSettings } from './Icons';

/** Mục chính, dùng chung cho menu máy tính (HeaderNavLinks) và thanh tab điện thoại (MobileNavLinks). */
export const MAIN_NAV = [
  { href: '/app', label: 'Dịch', Icon: IconTranslate, match: (p) => p === '/app' || p.startsWith('/app/jobs') },
  { href: '/app/cabin', label: 'Cabin', Icon: IconMic, match: (p) => p.startsWith('/app/cabin') },
  { href: '/app/video', label: 'Thuyết minh', Icon: IconVideo, match: (p) => p.startsWith('/app/video') },
];

/** Mục tài khoản: gom vào menu "Tài khoản" (bản dịch đã lưu, credit, cài đặt, quản trị) ở cả hai giao diện. */
export function accountNav(isAdmin) {
  return [
    { href: '/app/storage', label: 'Bản dịch đã lưu', Icon: IconFile, match: (p) => p.startsWith('/app/storage') },
    { href: '/app/billing', label: 'Credit và nạp tiền', Icon: IconWallet, match: (p) => p.startsWith('/app/billing') },
    { href: '/app/settings', label: 'Cài đặt', Icon: IconSettings, match: (p) => p.startsWith('/app/settings') },
    ...(isAdmin ? [{ href: '/admin', label: 'Quản trị', Icon: IconShield, match: (p) => p.startsWith('/admin') }] : []),
  ];
}

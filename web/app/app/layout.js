import AppShell from '@/components/AppShell';

export const metadata = { robots: { index: false, follow: false } };

/** Khu ứng dụng: dải nền teal rất nhạt ở đầu trang, nằm dưới nội dung. */
export default function PrivateLayout({ children }) {
  return (
    <AppShell>
    <div className="relative isolate">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-64 bg-gradient-to-b from-accent/[0.06] to-transparent" aria-hidden />
      {children}
    </div>
    </AppShell>
  );
}

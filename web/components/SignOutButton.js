'use client';
import { signOut } from 'next-auth/react';

export default function SignOutButton() {
  return (
    <button onClick={() => signOut({ callbackUrl: '/' })} className="rounded-lg px-3 py-2 text-muted hover:bg-paper">
      Thoát
    </button>
  );
}

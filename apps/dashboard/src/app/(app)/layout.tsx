import { Suspense, type ReactNode } from 'react';
import { connection } from 'next/server';
import { AppShell } from '@/features/shell/components/AppShell';

export default async function AuthenticatedAppLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--color-canvas)]" />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}

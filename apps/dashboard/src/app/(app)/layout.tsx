import { Suspense, type ReactNode } from 'react';
import { AppShell } from '@/features/shell/components/AppShell';

export default function AuthenticatedAppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--color-canvas)]" />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}

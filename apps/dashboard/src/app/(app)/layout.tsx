import type { ReactNode } from 'react';
import { AppShell } from '@/features/shell/components/AppShell';

export default function AuthenticatedAppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}

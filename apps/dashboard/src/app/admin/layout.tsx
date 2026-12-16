import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { AdminShell } from '@/features/admin/AdminShell';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await connection();
  return <AdminShell>{children}</AdminShell>;
}

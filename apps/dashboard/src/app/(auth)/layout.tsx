import type { ReactNode } from 'react';
import { connection } from 'next/server';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  await connection();
  return <>{children}</>;
}

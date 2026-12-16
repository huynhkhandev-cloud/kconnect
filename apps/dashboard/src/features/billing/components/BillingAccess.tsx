'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/features/auth/store/auth.store';

export function useCanManageBilling() {
  return useAuthStore(({ user, permissions }) => {
    if (!user || !permissions.includes('settings:write')) return false;
    const role = user.active_workspace_id ? user.workspace_role : user.role;
    return role === 'owner' || role === 'admin';
  });
}

export function BillingAccess({ children }: { children: ReactNode }) {
  const allowed = useCanManageBilling();
  const t = useTranslations('billing');
  if (allowed) return children;
  return (
    <div className="mx-auto max-w-xl rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 text-sm text-[var(--color-ink-muted)]">
      {t('billingOnly')}
    </div>
  );
}

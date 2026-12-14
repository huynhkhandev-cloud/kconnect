'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@/components/ui';

export function WorkspacePlaceholder({
  section,
  icon,
}: {
  section: 'inbox' | 'contacts' | 'reports' | 'settings';
  icon: ReactNode;
}) {
  const t = useTranslations('workspace');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">
          {t(`${section}Title`)}
        </h1>
      </div>
      <EmptyState
        icon={icon}
        title={t(`${section}EmptyTitle`)}
        description={t(`${section}EmptyBody`)}
      />
    </div>
  );
}

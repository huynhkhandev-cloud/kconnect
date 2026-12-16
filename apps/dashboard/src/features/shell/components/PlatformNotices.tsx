'use client';

import { useQuery } from '@tanstack/react-query';
import { Info, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/lib/http/api.client';

interface PlatformNoticesResponse {
  maintenance: { message: string; read_only: boolean; support_email: string | null } | null;
  announcements: { id: string; message: string; ends_at: string }[];
}

export function PlatformNotices() {
  const workspaceId = useAuthStore((state) => state.user?.active_workspace_id);
  const t = useTranslations('workspace');
  const { data } = useQuery({
    queryKey: ['billing', 'platform-notices', workspaceId],
    queryFn: () => apiClient.request<PlatformNoticesResponse>('/platform/notices'),
    enabled: Boolean(workspaceId),
    refetchInterval: 30_000,
    retry: false,
  });

  if (!workspaceId || !data) return null;
  const { maintenance, announcements } = data;
  if (!maintenance && !announcements.length) return null;

  return (
    <section
      aria-label={t('announcements')}
      className="max-h-[30vh] overflow-y-auto border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-4 text-sm"
    >
      {maintenance && (
        <div role="alert" className="flex items-start gap-2 py-2">
          <Wrench className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 [overflow-wrap:anywhere]">
            <strong>{t(maintenance.read_only ? 'maintenanceReadOnly' : 'maintenance')}</strong>{' '}
            {maintenance.message}
            {maintenance.support_email && (
              <>
                {' '}
                <a className="underline" href={'mailto:' + maintenance.support_email}>
                  {maintenance.support_email}
                </a>
              </>
            )}
          </p>
        </div>
      )}
      {announcements.map((item) => (
        <div key={item.id} role="status" className="flex items-start gap-2 py-2">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{item.message}</p>
        </div>
      ))}
    </section>
  );
}

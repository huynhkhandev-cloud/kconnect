'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useToastContext } from '@/components/ui';
import { authApi } from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { disconnectAgentSocket } from '@/lib/socket/socket.client';
import { switchWorkspace } from '../api/workspaces.api';

export const MY_WORKSPACES_QUERY_KEY = ['me', 'workspaces'] as const;

export function WorkspaceSwitcher() {
  const t = useTranslations('workspace');
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const user = useAuthStore((s) => s.user);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const { data: memberships = [] } = useQuery({
    queryKey: [...MY_WORKSPACES_QUERY_KEY, user?.id],
    queryFn: authApi.listMyWorkspaces,
    select: (items) => items.filter((item) => item.status === 'active'),
    enabled: Boolean(user),
    staleTime: 60_000,
    retry: false,
  });

  const activeWorkspace = memberships.find(
    (item) => item.workspace_id === user?.active_workspace_id,
  );

  const handleSwitch = async (workspaceId: string) => {
    if (switchingId || workspaceId === activeWorkspace?.workspace_id) return;
    setSwitchingId(workspaceId);
    try {
      await switchWorkspace(workspaceId);
    } catch {
      setSwitchingId(null);
      pushToast({ tone: 'danger', title: t('switchFailed'), description: t('retry') });
      return;
    }
    // Reload from the rotated cookie to discard component state and subscriptions.
    disconnectAgentSocket();
    queryClient.clear();
    window.location.replace('/inbox');
  };

  if (memberships.length === 0) {
    return null;
  }

  return (
    <div className="px-2 py-2 border-b border-[var(--color-border)]">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={t('switch')}
            disabled={Boolean(switchingId)}
            className="w-full flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-left text-xs hover:bg-[var(--color-surface-subtle)] transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Building2
                className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-ink)]"
                aria-hidden="true"
              />
              <span className="truncate font-medium text-[var(--color-ink)]">
                {activeWorkspace?.workspace_name ?? t('switch')}
              </span>
            </span>
            <ChevronsUpDown
              className="h-3.5 w-3.5 shrink-0 text-[var(--color-ink-muted)]"
              aria-hidden="true"
            />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            sideOffset={6}
            align="start"
            className="z-50 w-56 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 shadow-[var(--shadow-md)]"
          >
            <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium text-[var(--color-ink-muted)]">
              {t('list', { count: memberships.length })}
            </DropdownMenu.Label>
            {memberships.map((ws) => {
              const isCurrent = ws.workspace_id === activeWorkspace?.workspace_id;
              return (
                <DropdownMenu.Item
                  key={ws.workspace_id}
                  disabled={Boolean(switchingId) || isCurrent}
                  onSelect={() => void handleSwitch(ws.workspace_id)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-xs text-[var(--color-ink)] outline-none hover:bg-[var(--color-surface-subtle)] focus:bg-[var(--color-surface-subtle)]"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{ws.workspace_name}</span>
                    <span className="block truncate text-[11px] text-[var(--color-ink-muted)]">
                      /{ws.workspace_slug} · {t(ws.role)}
                    </span>
                  </span>
                  {isCurrent && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-ink)]"
                      aria-hidden="true"
                    />
                  )}
                </DropdownMenu.Item>
              );
            })}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--color-border)]" />
            <DropdownMenu.Item asChild>
              <Link
                href="/onboarding"
                className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-xs text-[var(--color-ink-secondary)] outline-none hover:bg-[var(--color-surface-subtle)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('onboarding')}</span>
              </Link>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

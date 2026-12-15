'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Bell, CheckCheck, Volume2, VolumeX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import {
  readNotificationAlertPrefs,
  requestBrowserNotificationPermission,
  saveNotificationAlertPrefs,
  type NotificationAlertPrefs,
} from '@/lib/notifications/browser-notifications.util';
import {
  NOTIFICATIONS_QUERY_KEY,
  UNREAD_NOTIFICATIONS_QUERY_KEY,
  getUnreadNotificationsCount,
  listNotifications,
  markNotificationsRead,
} from '../api/tickets.api';

/**
 * Live notifications bell with unread count badge, list, mark-all-read,
 * and individual browser/sound alert toggles (S1.11 / T1.11.4).
 */
export function NotificationBell() {
  const tNav = useTranslations('nav');
  const tWorkspace = useTranslations('workspace');
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const [prefs, setPrefs] = useState<NotificationAlertPrefs>(() => readNotificationAlertPrefs());

  const { data: unreadData } = useQuery({
    queryKey: UNREAD_NOTIFICATIONS_QUERY_KEY,
    queryFn: getUnreadNotificationsCount,
    enabled: Boolean(user),
    refetchInterval: 60_000,
  });

  const { data: notifications = [] } = useQuery({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: listNotifications,
    enabled: Boolean(user),
  });

  const markAllMutation = useMutation({
    mutationFn: () => markNotificationsRead({ all: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: UNREAD_NOTIFICATIONS_QUERY_KEY });
    },
  });

  const toggleSound = () => {
    const next: NotificationAlertPrefs = { ...prefs, soundEnabled: !prefs.soundEnabled };
    setPrefs(next);
    saveNotificationAlertPrefs(next);
  };

  const toggleBrowser = async () => {
    if (!prefs.browserEnabled) {
      const perm = await requestBrowserNotificationPermission();
      if (perm !== 'granted' && perm !== 'unsupported') {
        return;
      }
    }
    const next: NotificationAlertPrefs = { ...prefs, browserEnabled: !prefs.browserEnabled };
    setPrefs(next);
    saveNotificationAlertPrefs(next);
  };

  const unreadCount = unreadData?.unread_count ?? 0;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="sm" aria-label={tNav('notifications')} className="relative">
          <Bell className="h-4 w-4" aria-hidden="true" />
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-danger)] px-1 text-[10px] font-bold text-white">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-80 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] shadow-[var(--shadow-md)] overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2.5">
            <span className="text-xs font-semibold text-[var(--color-ink)]">
              {tNav('notifications')} ({unreadCount})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleSound}
                aria-label="Toggle notification sound"
                title={prefs.soundEnabled ? 'Sound on' : 'Sound off'}
                className="rounded p-1 text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-ink)] cursor-pointer"
              >
                {prefs.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void toggleBrowser()}
                className="rounded px-1.5 py-0.5 text-[11px] font-medium border border-[var(--color-border)] text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-subtle)] cursor-pointer"
              >
                {prefs.browserEnabled ? 'Browser: ON' : 'Browser: OFF'}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => markAllMutation.mutate()}
                  aria-label="Mark all notifications read"
                  className="rounded p-1 text-[var(--color-accent)] hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--color-border)]">
            {notifications.length === 0 ? (
              <p className="p-4 text-center text-xs text-[var(--color-ink-muted)]">
                {tWorkspace('notificationsEmpty')}
              </p>
            ) : (
              notifications.map((n) => (
                <Link
                  key={n.id}
                  href={n.ticket_id ? `/inbox/${n.ticket_id}` : '/inbox'}
                  className={`block px-3 py-2.5 text-left transition-colors hover:bg-[var(--color-surface-subtle)] ${
                    !n.is_read ? 'bg-[var(--color-accent-soft)]/30' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--color-ink)]">
                      {n.type === 'ticket_assigned'
                        ? 'Assigned ticket'
                        : n.type === 'mention'
                          ? 'Mentioned in note'
                          : 'New message'}
                    </span>
                    <span className="text-[10px] text-[var(--color-ink-muted)]">
                      {new Date(n.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[var(--color-ink-secondary)]">
                    {String(n.payload?.ticket_code ?? '')}{' '}
                    {String(n.payload?.preview ?? n.payload?.subject ?? '')}
                  </p>
                </Link>
              ))
            )}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

'use client';

import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { SupportedLocale } from '@kconnect/shared';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button, Input, Select, useToastContext } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ApiClientError } from '@/lib/http/api.client';
import {
  readNotificationAlertPrefs,
  saveNotificationAlertPrefs,
  type NotificationAlertPrefs,
} from '@/lib/notifications/browser-notifications.util';
import { logoutAllSessions, updateUser } from '../api/settings.api';

export function ProfileSettings() {
  const router = useRouter();
  const { pushToast } = useToastContext();
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);

  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [locale, setLocale] = useState<SupportedLocale>(user?.locale ?? 'vi');
  const [timeZone, setTimeZone] = useState(user?.time_zone ?? 'Asia/Ho_Chi_Minh');
  const [alertPrefs, setAlertPrefs] = useState<NotificationAlertPrefs>(() =>
    readNotificationAlertPrefs(),
  );

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!user) throw new Error('No user');
      return updateUser(user.id, {
        full_name: fullName.trim(),
        locale,
        time_zone: timeZone.trim(),
      });
    },
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Profile updated' });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to save profile',
      });
    },
  });

  const logoutAllMutation = useMutation({
    mutationFn: logoutAllSessions,
    onSuccess: () => {
      clearSession();
      router.replace('/login?reason=session_revoked');
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
  };

  const updateAlertToggle = (patch: Partial<NotificationAlertPrefs>) => {
    const next = { ...alertPrefs, ...patch };
    setAlertPrefs(next);
    saveNotificationAlertPrefs(next);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">Profile &amp; Preferences</h1>
        <p className="text-sm text-[var(--color-ink-muted)]">
          Manage your display name, language, notification sounds, and active sessions.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5"
      >
        <Input
          label="Full name"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <Select
          label="Preferred language"
          value={locale}
          onValueChange={(v) => setLocale(v as SupportedLocale)}
          options={[
            { value: 'vi', label: 'Tiếng Việt' },
            { value: 'en', label: 'English' },
          ]}
        />
        <Input label="Time zone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} />

        <div className="space-y-2 border-t border-[var(--color-border)] pt-4">
          <p className="text-xs font-semibold text-[var(--color-ink)]">
            Desktop &amp; sound alerts
          </p>
          <label className="flex items-center gap-2 text-xs text-[var(--color-ink-secondary)]">
            <input
              type="checkbox"
              checked={alertPrefs.soundEnabled}
              onChange={(e) => updateAlertToggle({ soundEnabled: e.target.checked })}
            />
            Play sound on new incoming customer message
          </label>
          <label className="flex items-center gap-2 text-xs text-[var(--color-ink-secondary)]">
            <input
              type="checkbox"
              checked={alertPrefs.browserEnabled}
              onChange={(e) => updateAlertToggle({ browserEnabled: e.target.checked })}
            />
            Show browser notifications when tab is in background
          </label>
        </div>

        <div className="flex justify-end">
          <Button type="submit" isLoading={saveMutation.isPending}>
            Save profile
          </Button>
        </div>
      </form>

      <div className="flex items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Sign out everywhere</h2>
          <p className="text-xs text-[var(--color-ink-muted)]">
            Revokes all active browser sessions and immediately disconnects open sockets.
          </p>
        </div>
        <Button
          variant="danger"
          size="sm"
          leftIcon={<LogOut className="h-3.5 w-3.5" />}
          isLoading={logoutAllMutation.isPending}
          onClick={() => logoutAllMutation.mutate()}
        >
          Log out all devices
        </Button>
      </div>
    </div>
  );
}

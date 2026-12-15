'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_TYPES,
  type NotificationChannel,
  type NotificationType,
  type SupportedLocale,
  type TwoFactorSetupResponse,
} from '@kconnect/shared';
import { Bell, LogOut, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Input, Select, useToastContext } from '@/components/ui';
import { authApi } from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ApiClientError } from '@/lib/http/api.client';
import {
  readNotificationAlertPrefs,
  saveNotificationAlertPrefs,
  type NotificationAlertPrefs,
} from '@/lib/notifications/browser-notifications.util';
import {
  getNotificationPreferences,
  logoutAllSessions,
  updateNotificationPreferences,
  updateUser,
} from '../api/settings.api';

const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  ticket_assigned: 'Ticket assigned to you',
  mention: '@Mention in internal note',
  new_message: 'New customer message',
  sla_at_risk: 'SLA at risk warning',
  sla_breached: 'SLA breach alert',
  automation_alert: 'Automation alert',
};

export function ProfileSettings() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const setSession = useAuthStore((s) => s.setSession);
  const clearSession = useAuthStore((s) => s.clearSession);

  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [locale, setLocale] = useState<SupportedLocale>(user?.locale ?? 'vi');
  const [timeZone, setTimeZone] = useState(user?.time_zone ?? 'Asia/Ho_Chi_Minh');
  const [alertPrefs, setAlertPrefs] = useState<NotificationAlertPrefs>(() =>
    readNotificationAlertPrefs(),
  );

  // Two-factor authentication (TOTP) state
  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');

  const isTwoFactorEnabled = Boolean(user?.two_factor_enabled);

  const notifPrefsQuery = useQuery({
    queryKey: ['notification-preferences'],
    queryFn: getNotificationPreferences,
  });

  const notifPrefsMutation = useMutation({
    mutationFn: (payload: Parameters<typeof updateNotificationPreferences>[0]) =>
      updateNotificationPreferences(payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(['notification-preferences'], updated);
      pushToast({ tone: 'success', title: 'Notification preferences saved' });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Save failed',
        description:
          err instanceof ApiClientError ? err.message : 'Unable to save notification preferences',
      });
    },
  });

  const handleToggleNotificationPref = (
    type: NotificationType,
    channel: NotificationChannel,
    enabled: boolean,
  ) => {
    notifPrefsMutation.mutate({
      preferences: {
        [type]: {
          [channel]: enabled,
        },
      },
    });
  };

  const setup2faMutation = useMutation({
    mutationFn: () => authApi.setupTwoFactor(),
    onSuccess: (data) => {
      setSetupData(data);
      setRecoveryCodes(null);
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: '2FA setup failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to start 2FA setup',
      });
    },
  });

  const verify2faMutation = useMutation({
    mutationFn: () => authApi.verifyTwoFactor(verifyCode.trim()),
    onSuccess: (res) => {
      setSetupData(null);
      setVerifyCode('');
      setRecoveryCodes(res.recovery_codes);
      if (user) {
        setSession({ ...user, two_factor_enabled: true }, permissions);
      }
      pushToast({ tone: 'success', title: 'Two-factor authentication enabled' });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Verification failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid code',
      });
    },
  });

  const disable2faMutation = useMutation({
    mutationFn: () =>
      authApi.disableTwoFactor({ password: disablePassword, code: disableCode.trim() }),
    onSuccess: () => {
      setDisablePassword('');
      setDisableCode('');
      setRecoveryCodes(null);
      if (user) {
        setSession({ ...user, two_factor_enabled: false }, permissions);
      }
      pushToast({ tone: 'info', title: 'Two-factor authentication disabled' });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Disable failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid password or code',
      });
    },
  });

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

      <div className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Notification Preferences
            </h2>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Choose which events notify you in-app, via browser notifications, or by email.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
              <tr>
                <th className="py-2 pr-3 font-medium">Event</th>
                <th className="px-3 py-2 text-center font-medium">In-app</th>
                <th className="px-3 py-2 text-center font-medium">Browser</th>
                <th className="px-3 py-2 text-center font-medium">Email</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {NOTIFICATION_TYPES.map((type) => {
                const row =
                  notifPrefsQuery.data?.preferences[type] ?? DEFAULT_NOTIFICATION_PREFERENCES[type];
                return (
                  <tr key={type}>
                    <td className="py-2.5 pr-3 text-[var(--color-ink)]">
                      {NOTIFICATION_TYPE_LABELS[type]}
                    </td>
                    {(['in_app', 'browser', 'email'] as const).map((channel) => (
                      <td key={channel} className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${NOTIFICATION_TYPE_LABELS[type]} — ${channel.replace('_', ' ')}`}
                          checked={row[channel]}
                          disabled={notifPrefsMutation.isPending}
                          onChange={(e) =>
                            handleToggleNotificationPref(type, channel, e.target.checked)
                          }
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--color-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Two-Factor Authentication (TOTP)
              </h2>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Protect your account with an authenticator app and one-time recovery codes.
              </p>
            </div>
          </div>
          <Badge tone={isTwoFactorEnabled ? 'success' : 'neutral'}>
            {isTwoFactorEnabled ? 'Enabled' : 'Disabled'}
          </Badge>
        </div>

        {recoveryCodes && (
          <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-subtle)] p-3">
            <p className="text-xs font-semibold text-[var(--color-ink)]">
              Save your recovery codes now — they will not be shown again:
            </p>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-xs text-[var(--color-ink)]">
              {recoveryCodes.map((code) => (
                <span key={code} className="rounded bg-[var(--color-surface)] px-2 py-1">
                  {code}
                </span>
              ))}
            </div>
          </div>
        )}

        {!isTwoFactorEnabled && !setupData && (
          <div>
            <Button
              size="sm"
              variant="secondary"
              isLoading={setup2faMutation.isPending}
              onClick={() => setup2faMutation.mutate()}
            >
              Set up 2FA
            </Button>
          </div>
        )}

        {!isTwoFactorEnabled && setupData && (
          <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
            <p className="text-xs text-[var(--color-ink-secondary)]">
              Add this key to your authenticator app (Google Authenticator, 1Password, Authy) and
              enter the generated 6-digit code below:
            </p>
            <code className="block break-all rounded bg-[var(--color-surface-subtle)] px-2.5 py-1.5 font-mono text-xs text-[var(--color-ink)]">
              {setupData.secret}
            </code>
            <p className="break-all font-mono text-[11px] text-[var(--color-ink-muted)]">
              {setupData.otpauth_uri}
            </p>
            <div className="flex items-end gap-2">
              <Input
                label="6-digit code"
                placeholder="123456"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
              />
              <Button
                size="sm"
                isLoading={verify2faMutation.isPending}
                onClick={() => verify2faMutation.mutate()}
              >
                Verify &amp; Enable
              </Button>
            </div>
          </div>
        )}

        {isTwoFactorEnabled && (
          <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
            <p className="text-xs text-[var(--color-ink-muted)]">
              Enter your password and current authenticator (or recovery) code to disable 2FA.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                label="Current password"
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
              />
              <Input
                label="TOTP or recovery code"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="danger"
              isLoading={disable2faMutation.isPending}
              onClick={() => disable2faMutation.mutate()}
            >
              Disable 2FA
            </Button>
          </div>
        )}
      </div>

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

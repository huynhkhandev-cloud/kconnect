'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
  type OutboundDeliveryStatus,
  type SocialAccountHealthStatus,
} from '@kconnect/shared';
import { AlertTriangle, MessageCircle, RefreshCw, Send, ShieldAlert, Unplug } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { cn } from '@/lib/utils/cn.util';
import {
  SOCIAL_ACCOUNTS_QUERY_KEY,
  SOCIAL_DELIVERIES_QUERY_KEY,
  connectOfficialSocialAccount,
  connectPersonalSocialAccount,
  disconnectSocialAccount,
  listSocialAccounts,
  listSocialDeliveries,
  retrySocialDelivery,
  sendZnsTemplateMessage,
} from '../api/social-channels.api';

type SocialTab = 'official' | 'personal' | 'deliveries';

const HEALTH_TONE: Record<
  SocialAccountHealthStatus,
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  ok: 'success',
  token_expiring: 'warning',
  revoked: 'danger',
  rate_limited: 'warning',
  paused_anomaly: 'danger',
  disconnected: 'neutral',
};

const DELIVERY_TONE: Record<
  OutboundDeliveryStatus,
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  queued: 'neutral',
  sent: 'info',
  delivered: 'success',
  read: 'success',
  failed: 'danger',
  dead_letter: 'danger',
};

export function SocialChannelsWorkbench() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [activeTab, setActiveTab] = useState<SocialTab>('official');

  // Official connect form
  const [officialKind, setOfficialKind] = useState<'facebook_page' | 'zalo_oa'>('facebook_page');
  const [externalId, setExternalId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accessToken, setAccessToken] = useState('');

  // Personal connect form (D-024)
  const [personalKind, setPersonalKind] = useState<'zalo_personal' | 'facebook_personal'>(
    'zalo_personal',
  );
  const [personalExtId, setPersonalExtId] = useState('');
  const [personalName, setPersonalName] = useState('');
  const [sessionBlob, setSessionBlob] = useState('');
  const [dailyCap, setDailyCap] = useState(100);
  const [riskAccepted, setRiskAccepted] = useState(false);

  // ZNS template send form
  const [znsAccountId, setZnsAccountId] = useState('');
  const [znsPhone, setZnsPhone] = useState('');
  const [znsTemplateId, setZnsTemplateId] = useState('');
  const [znsIsOtp, setZnsIsOtp] = useState(false);

  const accountsQuery = useQuery({
    queryKey: SOCIAL_ACCOUNTS_QUERY_KEY,
    queryFn: listSocialAccounts,
  });

  const deliveriesQuery = useQuery({
    queryKey: SOCIAL_DELIVERIES_QUERY_KEY,
    queryFn: () => listSocialDeliveries({ limit: 50 }),
    enabled: activeTab === 'deliveries',
  });

  const connectOfficialMutation = useMutation({
    mutationFn: () =>
      connectOfficialSocialAccount({
        kind: officialKind,
        external_id: externalId.trim(),
        display_name: displayName.trim(),
        access_token: accessToken.trim(),
      }),
    onSuccess: () => {
      setExternalId('');
      setDisplayName('');
      setAccessToken('');
      void queryClient.invalidateQueries({ queryKey: SOCIAL_ACCOUNTS_QUERY_KEY });
      pushToast({ title: 'Official channel connected', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to connect channel',
        description: err instanceof Error ? err.message : 'Check plan & credentials',
        tone: 'danger',
      });
    },
  });

  const connectPersonalMutation = useMutation({
    mutationFn: () =>
      connectPersonalSocialAccount({
        kind: personalKind,
        external_id: personalExtId.trim(),
        display_name: personalName.trim(),
        session_blob: sessionBlob.trim(),
        risk_consent_version: PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
        risk_consent_accepted: true,
        daily_message_cap: dailyCap,
        min_delay_ms: 3000,
      }),
    onSuccess: () => {
      setPersonalExtId('');
      setPersonalName('');
      setSessionBlob('');
      setRiskAccepted(false);
      void queryClient.invalidateQueries({ queryKey: SOCIAL_ACCOUNTS_QUERY_KEY });
      pushToast({ title: 'Personal channel connected (manual replies only)', tone: 'warning' });
    },
    onError: (err) => {
      pushToast({
        title: 'Unable to connect personal channel',
        description: err instanceof Error ? err.message : 'Check feature flag & plan add-on',
        tone: 'danger',
      });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: disconnectSocialAccount,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SOCIAL_ACCOUNTS_QUERY_KEY });
      pushToast({ title: 'Channel disconnected & credentials wiped', tone: 'info' });
    },
  });

  const sendZnsMutation = useMutation({
    mutationFn: () =>
      sendZnsTemplateMessage({
        account_id: znsAccountId,
        recipient_phone: znsPhone.trim(),
        template_id: znsTemplateId.trim(),
        params: { customer_name: 'Customer' },
        is_otp: znsIsOtp,
      }),
    onSuccess: () => {
      setZnsPhone('');
      setZnsTemplateId('');
      void queryClient.invalidateQueries({ queryKey: SOCIAL_DELIVERIES_QUERY_KEY });
      pushToast({ title: 'Zalo ZNS template sent', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'ZNS send failed',
        description: err instanceof Error ? err.message : 'Check ZNS hours (06:00-22:00 VN)',
        tone: 'danger',
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: retrySocialDelivery,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SOCIAL_DELIVERIES_QUERY_KEY });
      pushToast({ title: 'Delivery retried', tone: 'success' });
    },
  });

  const accounts = accountsQuery.data?.items ?? [];
  const officialAccounts = accounts.filter((a) => !a.is_personal);
  const personalAccounts = accounts.filter((a) => a.is_personal);
  const zaloOaAccounts = officialAccounts.filter((a) => a.kind === 'zalo_oa');

  const handleOfficialSubmit = (e: FormEvent) => {
    e.preventDefault();
    connectOfficialMutation.mutate();
  };

  const handlePersonalSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!riskAccepted) return;
    connectPersonalMutation.mutate();
  };

  const handleZnsSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendZnsMutation.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--color-ink)]">
          <MessageCircle className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
          Social Messaging Channels
        </h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Manage official Facebook Pages &amp; Zalo OA connections, reply windows, ZNS templates,
          outbound delivery retries, and optional personal add-on channels.
        </p>
      </header>

      {accountsQuery.data?.personal_kill_switch && (
        <ErrorBanner message="Global personal-channel kill switch is active. All personal channel sends are paused; official channels are unaffected." />
      )}

      <div
        role="tablist"
        aria-label="Social channel sections"
        className="flex flex-wrap gap-2 border-b border-[var(--color-border)] pb-2"
      >
        {(
          [
            { key: 'official', label: 'Official Channels (FB Page & Zalo OA)' },
            { key: 'personal', label: 'Personal Add-On (High Risk)' },
            { key: 'deliveries', label: 'ZNS Templates & Delivery Log' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              'rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium cursor-pointer',
              activeTab === tab.key
                ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-subtle)]',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OFFICIAL CHANNELS */}
      {activeTab === 'official' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleOfficialSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Connect Facebook Page or Zalo OA
            </h2>
            <div>
              <label
                htmlFor="social-official-kind"
                className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
              >
                Platform
              </label>
              <select
                id="social-official-kind"
                value={officialKind}
                onChange={(e) => setOfficialKind(e.target.value as 'facebook_page' | 'zalo_oa')}
                className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="facebook_page">
                  Facebook Page (Messenger 24h / 7d HUMAN_AGENT)
                </option>
                <option value="zalo_oa">Zalo Official Account (48h CS + ZNS)</option>
              </select>
            </div>
            <Input
              aria-label="External Page or OA ID"
              placeholder="Page ID or OA ID"
              value={externalId}
              onChange={(e) => setExternalId(e.target.value)}
              required
            />
            <Input
              aria-label="Channel display name"
              placeholder="Display name (e.g. Acme Support OA)"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
            <Input
              aria-label="Access token"
              type="password"
              placeholder="Long-lived Page / OA access token"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              required
            />
            <Button type="submit" size="sm" isLoading={connectOfficialMutation.isPending}>
              Connect Official Channel
            </Button>
          </form>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Connected Official Accounts ({officialAccounts.length})
            </h2>
            {accountsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : officialAccounts.length === 0 ? (
              <EmptyState
                title="No official social accounts connected"
                description="Connect a Facebook Page or Zalo OA to bring conversations into the unified inbox."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-xs">
                {officialAccounts.map((acc) => (
                  <li key={acc.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-medium text-[var(--color-ink)]">{acc.display_name}</div>
                      <div className="text-[11px] text-[var(--color-ink-muted)]">
                        {acc.kind} · ID: {acc.external_id}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={HEALTH_TONE[acc.status]}>{acc.status}</Badge>
                      {acc.token_expiry_alert_level !== 'none' && (
                        <Badge tone="warning">Token: {acc.token_expiry_alert_level}</Badge>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Disconnect ${acc.display_name}`}
                        onClick={() => disconnectMutation.mutate(acc.id)}
                      >
                        <Unplug className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: PERSONAL ADD-ON (D-024) */}
      {activeTab === 'personal' && (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex gap-3 rounded-[var(--radius-lg)] border border-amber-300 bg-amber-50/70 p-4 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
          >
            <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold">
                High-Risk Unofficial Personal Channel Notice ({PERSONAL_CHANNEL_RISK_NOTICE_VERSION}
                )
              </div>
              <p>
                Personal Zalo/Facebook automation violates platform terms and may result in account
                suspension. KConnect enforces manual human replies only (no marketing campaigns, no
                AI auto-reply), randomized pacing, daily caps, and automatic pause on anomalies.
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={handlePersonalSubmit}
              className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Connect Personal Account (Add-On)
              </h2>
              <select
                aria-label="Personal channel platform"
                value={personalKind}
                onChange={(e) =>
                  setPersonalKind(e.target.value as 'zalo_personal' | 'facebook_personal')
                }
                className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="zalo_personal">Zalo Personal (recommended first)</option>
                <option value="facebook_personal">Facebook Personal (experimental)</option>
              </select>
              <Input
                aria-label="Personal account ID"
                placeholder="Account phone or external ID"
                value={personalExtId}
                onChange={(e) => setPersonalExtId(e.target.value)}
                required
              />
              <Input
                aria-label="Personal account display name"
                placeholder="Display name"
                value={personalName}
                onChange={(e) => setPersonalName(e.target.value)}
                required
              />
              <Input
                aria-label="Encrypted session token"
                type="password"
                placeholder="Session token blob (encrypted at rest)"
                value={sessionBlob}
                onChange={(e) => setSessionBlob(e.target.value)}
                required
              />
              <div>
                <label
                  htmlFor="personal-daily-cap"
                  className="mb-1 block text-xs font-medium text-[var(--color-ink)]"
                >
                  Daily Message Cap (5–500)
                </label>
                <Input
                  id="personal-daily-cap"
                  type="number"
                  min={5}
                  max={500}
                  value={dailyCap}
                  onChange={(e) => setDailyCap(Number(e.target.value) || 50)}
                />
              </div>
              <label className="flex items-start gap-2 text-xs text-[var(--color-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={riskAccepted}
                  onChange={(e) => setRiskAccepted(e.target.checked)}
                />
                <span>
                  I accept the account-suspension risk ({PERSONAL_CHANNEL_RISK_NOTICE_VERSION}) and
                  understand KConnect is not liable for platform restrictions.
                </span>
              </label>
              <Button
                type="submit"
                size="sm"
                disabled={!riskAccepted}
                isLoading={connectPersonalMutation.isPending}
              >
                Connect Personal Account
              </Button>
            </form>

            <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Connected Personal Accounts ({personalAccounts.length})
              </h2>
              {personalAccounts.length === 0 ? (
                <EmptyState
                  title="No personal accounts connected"
                  description="Personal accounts require an eligible plan add-on and explicit risk consent."
                />
              ) : (
                <ul className="divide-y divide-[var(--color-border)] text-xs">
                  {personalAccounts.map((acc) => (
                    <li key={acc.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div>
                        <div className="font-medium text-[var(--color-ink)]">
                          {acc.display_name}
                        </div>
                        <div className="text-[11px] text-[var(--color-ink-muted)]">
                          {acc.kind} · Daily: {acc.daily_sent_count}/{acc.daily_message_cap ?? '∞'}
                        </div>
                        {acc.last_error && (
                          <div className="flex items-center gap-1 text-[11px] text-rose-600">
                            <AlertTriangle className="h-3 w-3" /> {acc.last_error}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={HEALTH_TONE[acc.status]}>{acc.status}</Badge>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Disconnect ${acc.display_name}`}
                          onClick={() => disconnectMutation.mutate(acc.id)}
                        >
                          <Unplug className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: ZNS TEMPLATES & DELIVERY LOG */}
      {activeTab === 'deliveries' && (
        <div className="space-y-5">
          <form
            onSubmit={handleZnsSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Send Zalo ZNS Template (Outside 48h Window)
            </h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <select
                aria-label="Zalo OA account"
                value={znsAccountId}
                onChange={(e) => setZnsAccountId(e.target.value)}
                required
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                <option value="">Select Zalo OA…</option>
                {zaloOaAccounts.map((oa) => (
                  <option key={oa.id} value={oa.id}>
                    {oa.display_name}
                  </option>
                ))}
              </select>
              <Input
                aria-label="Recipient phone"
                placeholder="0909123456"
                value={znsPhone}
                onChange={(e) => setZnsPhone(e.target.value)}
                required
              />
              <Input
                aria-label="ZNS template ID"
                placeholder="Template ID (e.g. tpl_order_01)"
                value={znsTemplateId}
                onChange={(e) => setZnsTemplateId(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--color-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={znsIsOtp}
                  onChange={(e) => setZnsIsOtp(e.target.checked)}
                />
                <span>OTP template (exempt from 22:00–06:00 VN quiet hours)</span>
              </label>
              <Button
                type="submit"
                size="sm"
                leftIcon={<Send className="h-3.5 w-3.5" />}
                isLoading={sendZnsMutation.isPending}
              >
                Send ZNS
              </Button>
            </div>
          </form>

          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
            {deliveriesQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (deliveriesQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No outbound deliveries yet"
                description="ZNS templates and social outbound deliveries appear here with retry controls."
              />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Kind</th>
                    <th className="px-4 py-2.5">Tag</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Attempts</th>
                    <th className="px-4 py-2.5">Cost (VND)</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {deliveriesQuery.data?.items.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">{d.kind}</td>
                      <td className="px-4 py-2.5 text-[var(--color-ink-muted)]">
                        {d.messaging_tag ?? '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={DELIVERY_TONE[d.status]}>{d.status}</Badge>
                      </td>
                      <td className="px-4 py-2.5">{d.attempts}</td>
                      <td className="px-4 py-2.5">{d.cost_vnd.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right">
                        {(d.status === 'failed' || d.status === 'dead_letter') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                            onClick={() => retryMutation.mutate(d.id)}
                          >
                            Retry
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

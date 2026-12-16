'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import type { PlanDto } from '@kconnect/shared';
import { Button, Input, Skeleton } from '@/components/ui';
import { apiClient } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminActionDialog } from './AdminActionDialog';
import { loadPlans } from './workspaces.api';
import styles from './admin.module.css';

const toggles = [
  'feature_signup',
  'feature_sepay_checkout',
  'feature_email_channel',
  'block_disposable_email',
  'maintenance_mode',
  'maintenance_read_only',
] as const;
type Toggle = (typeof toggles)[number];
type Policy = Record<Toggle, boolean> & {
  version: number;
  signup_mode: string;
  max_free_workspaces_per_user: number;
  reserved_slugs: string[];
  grace_days: number;
  renewal_lead_days: number;
  default_signup_plan: string;
  trial_plan_code: string | null;
  trial_days: number | null;
  vat_mode: string;
  vat_rate: number;
  support_email: string | null;
  receiving_account_name: string | null;
  maintenance_message: string;
};
type Changes = Partial<Omit<Policy, 'version'>>;

function PolicyForm({
  initial,
  plans,
  onReload,
}: {
  initial: Policy;
  plans: PlanDto[];
  onReload: () => void;
}) {
  const t = useTranslations('admin');
  const [trial, setTrial] = useState(initial.trial_plan_code ?? '');
  const [review, setReview] = useState<Changes | null>(null);
  const [stale, setStale] = useState(false);
  const [empty, setEmpty] = useState(false);
  const candidates = plans.filter(
    (plan) => plan.status === 'active' && !plan.is_default_plan && plan.visibility === 'public',
  );
  function toggle(name: Toggle) {
    return (
      <label className={styles.actions + ' text-sm'}>
        <input name={name} type="checkbox" defaultChecked={initial[name]} />
        {t(name)}
      </label>
    );
  }
  function number(
    name:
      | 'trial_days'
      | 'vat_rate'
      | 'max_free_workspaces_per_user'
      | 'grace_days'
      | 'renewal_lead_days',
    max: number,
  ) {
    return (
      <Input
        type="number"
        label={t(name)}
        name={name}
        defaultValue={initial[name] ?? undefined}
        min={name === 'vat_rate' ? 0 : 1}
        max={max}
        required
      />
    );
  }
  function select(name: 'signup_mode' | 'vat_mode', options: string[]) {
    return (
      <label className={styles.field}>
        {t(name)}
        <select name={name} defaultValue={initial[name]}>
          {options.map((key) => (
            <option key={key} value={key}>
              {t(key === 'open' ? 'openSignup' : key)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function show(value: unknown) {
    if (typeof value === 'boolean') return t(value ? 'enabled' : 'disabled');
    return Array.isArray(value) ? value.join(', ') || '—' : String(value ?? '—');
  }
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const values: Changes = {
      signup_mode: text('signup_mode'),
      max_free_workspaces_per_user: Number(form.get('max_free_workspaces_per_user')),
      reserved_slugs: [
        ...new Set(
          text('reserved_slugs')
            .toLowerCase()
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ],
      grace_days: Number(form.get('grace_days')),
      renewal_lead_days: Number(form.get('renewal_lead_days')),
      trial_plan_code: trial || null,
      trial_days: trial ? Number(form.get('trial_days')) : null,
      vat_rate: Number(form.get('vat_rate')),
      vat_mode: text('vat_mode'),
      support_email: text('support_email') || null,
      receiving_account_name: text('receiving_account_name') || null,
      maintenance_message: text('maintenance_message'),
    };
    for (const name of toggles) values[name] = form.has(name);
    const changes = Object.fromEntries(
      Object.entries(values).filter(
        ([key, value]) => JSON.stringify(initial[key as keyof Policy]) !== JSON.stringify(value),
      ),
    );
    if (Object.keys(changes).length) setReview(changes);
    else setEmpty(true);
  }
  const group = styles.panel + ' grid grid-cols-1 content-start gap-4';
  return (
    <>
      <form onSubmit={preview} onChange={() => setEmpty(false)} className="grid grid-cols-1 gap-4">
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <section className={group}>
            <h2>{t('signup')}</h2>
            {toggle('feature_signup')}
            {select('signup_mode', ['open', 'invite_only', 'closed'])}
            <p className={styles.muted}>
              {t('default_signup_plan')} · {initial.default_signup_plan}
            </p>
            {number('max_free_workspaces_per_user', 20)}
            {toggle('block_disposable_email')}
            <label className={styles.field}>
              {t('reserved_slugs')}
              <textarea
                name="reserved_slugs"
                defaultValue={initial.reserved_slugs.join(', ')}
                rows={3}
              />
            </label>
            <label className={styles.field}>
              {t('trial_plan_code')}
              <select
                name="trial_plan_code"
                value={trial}
                onChange={(e) => setTrial(e.target.value)}
              >
                <option value="">{t('noTrial')}</option>
                {trial && !candidates.some((plan) => plan.code === trial) && (
                  <option value={trial}>{trial}</option>
                )}
                {candidates.map((plan) => (
                  <option key={plan.id} value={plan.code}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </label>
            {trial && number('trial_days', 365)}
          </section>
          <section className={group}>
            <h2>{t('policyBilling')}</h2>
            {toggle('feature_sepay_checkout')}
            {number('grace_days', 60)}
            {number('renewal_lead_days', 30)}
            {select('vat_mode', ['inclusive', 'exclusive'])}
            {number('vat_rate', 100)}
            <Input
              name="receiving_account_name"
              label={t('receiving_account_name')}
              maxLength={120}
              defaultValue={initial.receiving_account_name ?? ''}
            />
          </section>
          <section className={group}>
            <h2>{t('featuresPolicy')}</h2>
            {toggle('feature_email_channel')}
            <Input
              name="support_email"
              label={t('support_email')}
              type="email"
              defaultValue={initial.support_email ?? ''}
            />
            {toggle('maintenance_mode')}
            {toggle('maintenance_read_only')}
            <label className={styles.field}>
              {t('maintenance_message')}
              <textarea
                required
                maxLength={500}
                rows={4}
                name="maintenance_message"
                defaultValue={initial.maintenance_message}
              />
            </label>
          </section>
        </div>
        <div className={styles.actions}>
          <Button type="submit" disabled={stale}>
            {t('reviewSettings')}
          </Button>
          <span className={styles.muted}>
            {t('version')} {initial.version}
          </span>
          {empty && <span role="status">{t('unchangedSettings')}</span>}
          {stale && (
            <>
              <span role="alert">{t('staleSettings')}</span>
              <Button type="button" onClick={onReload}>
                {t('refreshSettings')}
              </Button>
            </>
          )}
        </div>
      </form>
      {review && (
        <AdminActionDialog
          title={t('applySettings')}
          description={t('version') + ' ' + initial.version}
          path="platform-settings"
          method="PUT"
          elevated
          onConflict={() => {
            setReview(null);
            setStale(true);
          }}
          fields={() => ({ version: initial.version, changes: review })}
          close={() => setReview(null)}
        >
          <dl>
            {Object.entries(review).map(([key, next]) => (
              <div key={key} className="mb-3">
                <dt className="font-semibold">{t(key)}</dt>
                <dd>
                  {show(initial[key as keyof Policy])} → {show(next)}
                </dd>
              </div>
            ))}
          </dl>
        </AdminActionDialog>
      )}
    </>
  );
}

export function PlatformSettings() {
  const userId = useAuthStore((s) => s.user?.id);
  const t = useTranslations('admin');
  const settings = useQuery({
    queryKey: ['admin', userId, 'settings'],
    queryFn: ({ signal }) => apiClient.request<Policy>('/admin/platform-settings', { signal }),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const plans = useQuery({
    queryKey: ['admin', userId, 'plans'],
    queryFn: loadPlans,
    gcTime: 0,
    retry: false,
  });
  if (settings.isError || plans.isError)
    return (
      <p role="alert">
        {t('failed')}
        <Button
          onClick={() => {
            void settings.refetch();
            void plans.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </p>
    );
  if (!settings.data || !plans.data) return <Skeleton className="h-48" />;
  return (
    <PolicyForm
      key={settings.data.version}
      initial={settings.data}
      plans={plans.data}
      onReload={() => void settings.refetch()}
    />
  );
}

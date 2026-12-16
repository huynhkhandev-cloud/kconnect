'use client';

import { PolicyLinks } from '@/features/legal/PolicyLinks';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useCatalogLabels } from '../catalog-labels';
import type { BillingInterval } from '@kconnect/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Skeleton, useToastContext } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import { billingApi, formatVnd, type InvoicePaymentDetailsResponse } from '../api/billing.api';
import { BILLING_USAGE_QUERY_KEY } from './BillingStatusBanner';
import { BillingRecords } from './BillingRecords';
import { BillingIntervalPicker, PlanComparison, usePublicCatalog } from './PlanCatalog';

interface DowngradeBlocker {
  feature: string;
  current: number;
  target_limit: number;
}

export function BillingDashboard() {
  const router = useRouter();
  const client = useQueryClient();
  const { pushToast } = useToastContext();
  const t = useTranslations('billing');
  const labels = useCatalogLabels();
  const format = useFormatter();
  const [interval, setInterval] = useState<BillingInterval>('month');
  const [blockers, setBlockers] = useState<DowngradeBlocker[]>([]);

  const summary = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: billingApi.getSubscription,
  });
  const usage = useQuery({
    queryKey: BILLING_USAGE_QUERY_KEY,
    queryFn: billingApi.getUsage,
  });
  const catalog = usePublicCatalog();

  function refresh() {
    void client.invalidateQueries({ queryKey: ['billing'] });
  }

  function reportError(error: Error) {
    if (error instanceof ApiClientError && error.status === 402) return;
    pushToast({ tone: 'danger', title: t('failed') });
  }

  function handleCheckout({ invoice }: InvoicePaymentDetailsResponse) {
    refresh();
    if (invoice.status === 'paid') {
      pushToast({ tone: 'success', title: t('confirmed') });
    } else {
      router.push('/settings/billing/invoices/' + invoice.id + '/pay');
    }
  }

  const checkout = useMutation({
    mutationFn: (code: string) => billingApi.checkout({ plan_code: code, interval }),
    onSuccess: handleCheckout,
    onError: reportError,
  });
  const addOn = useMutation({
    mutationFn: (code: string) => billingApi.checkoutAddOn({ add_on_code: code, quantity: 1 }),
    onSuccess: handleCheckout,
    onError: reportError,
  });
  const trial = useMutation({
    mutationFn: billingApi.startTrial,
    onSuccess: refresh,
    onError: reportError,
  });
  const downgrade = useMutation({
    mutationFn: (code: string) => billingApi.scheduleDowngrade({ plan_code: code, interval }),
    onMutate: () => setBlockers([]),
    onSuccess: () => {
      refresh();
      pushToast({ tone: 'success', title: t('scheduled') });
    },
    onError: (error) => {
      const details = error instanceof ApiClientError ? error.details : undefined;
      if (details && !Array.isArray(details) && Array.isArray(details.blockers)) {
        setBlockers(details.blockers as DowngradeBlocker[]);
        return;
      }
      reportError(error);
    },
  });
  const renewal = useMutation({
    mutationFn: async (keep: boolean) => {
      if (keep) await billingApi.resubscribe();
      else await billingApi.cancelSubscription();
    },
    onSuccess: (_, keep) => {
      refresh();
      pushToast({ tone: 'success', title: t(keep ? 'renewed' : 'cancelled') });
    },
    onError: reportError,
  });

  if (summary.isLoading || usage.isLoading || catalog.isLoading) {
    return <Skeleton className="h-52 w-full" />;
  }
  if (!summary.data || !usage.data || !catalog.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        {t('loadFailed')}
        <Button
          onClick={() => {
            refresh();
            void catalog.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  const { subscription, credit_balance, billing_profile } = summary.data;
  const { meters, gauges } = usage.data;
  const { plans, features, add_on_packs } = catalog.data;
  const current = plans.find((plan) => plan.id === subscription.plan_id);
  const currentPrice = current?.prices?.find(
    (price) => price.interval === subscription.interval && price.is_active,
  );
  const busy =
    checkout.isPending ||
    addOn.isPending ||
    downgrade.isPending ||
    renewal.isPending ||
    trial.isPending;
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: 'medium' });
  const featureLabel = (key: string) =>
    labels.feature(key, features.find((item) => item.key === key)?.description);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Link href="/pricing" className="text-sm font-medium underline">
          {t('pricing')}
        </Link>
      </header>
      <section className="flex flex-wrap items-center justify-between gap-5 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div className="min-w-0 space-y-2">
          <h2 className="text-sm text-[var(--color-ink-secondary)]">{t('currentPlan')}</h2>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-2xl font-semibold [overflow-wrap:anywhere]">
              {subscription.plan_name}
            </p>
            <Badge tone={subscription.status === 'active' ? 'success' : 'warning'}>
              {t(subscription.status)}
            </Badge>
          </div>
          <p className="text-sm">
            {subscription.status === 'trialing' && subscription.trial_ends_at
              ? t('trialEnds', { date: date(subscription.trial_ends_at) })
              : subscription.current_period_end
                ? t('currentPeriod', { date: date(subscription.current_period_end) })
                : t('permanent')}
          </p>
          {subscription.pending_change && (
            <p className="text-sm">
              {t('upcoming', {
                plan:
                  subscription.pending_change.plan_name ??
                  subscription.pending_change.plan_code ??
                  '',
                date: date(subscription.pending_change.effective_at),
              })}
            </p>
          )}
          {subscription.cancel_at_period_end && <p className="text-sm">{t('cancelled')}</p>}
        </div>
        <div className="space-y-2">
          <p className="text-sm">
            {t('credit')} <strong>{formatVnd(credit_balance)}</strong>
          </p>
          {!subscription.is_default_plan && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => renewal.mutate(subscription.cancel_at_period_end)}
            >
              {t(subscription.cancel_at_period_end ? 'keep' : 'cancel')}
            </Button>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <h2 className="mb-4 font-semibold">{t('meters')}</h2>
          <div className="space-y-4">
            {meters
              .filter((meter) => meter.unlimited || meter.granted || meter.used)
              .map((meter) => {
                const percent = Math.max(0, Math.min(100, meter.percent ?? 0));
                return (
                  <div key={meter.feature} className="space-y-1.5">
                    <div className="flex flex-wrap justify-between gap-1 text-sm">
                      <span>{featureLabel(meter.feature)}</span>
                      <strong className="tabular-nums">
                        {meter.used} / {meter.unlimited ? t('unlimited') : meter.granted}
                      </strong>
                    </div>
                    {!meter.unlimited && (
                      <div
                        role="progressbar"
                        aria-label={featureLabel(meter.feature)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                        className="h-2 overflow-hidden rounded-full bg-[var(--color-rail)]"
                      >
                        <div
                          className={
                            percent >= 100
                              ? 'h-full bg-[var(--color-danger)]'
                              : 'h-full bg-[var(--color-accent)]'
                          }
                          style={{ width: percent + '%' }}
                        />
                      </div>
                    )}
                    {meter.resets_at && (
                      <p className="text-xs text-[var(--color-ink-secondary)]">
                        {t('reset', { date: date(meter.resets_at) })}
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        </section>
        <section className="min-w-0 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <h2 className="mb-4 font-semibold">{t('capacity')}</h2>
          <dl className="grid gap-2 sm:grid-cols-2">
            {gauges
              .filter((gauge) => gauge.unlimited || gauge.limit || gauge.current)
              .map((gauge) => (
                <div
                  key={gauge.feature}
                  className="rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-3"
                >
                  <dt className="text-xs text-[var(--color-ink-secondary)]">
                    {featureLabel(gauge.feature)}
                  </dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums">
                    {gauge.current} / {gauge.unlimited ? t('unlimited') : gauge.limit}
                  </dd>
                </div>
              ))}
          </dl>
        </section>
      </div>

      <section className="space-y-4" id="plans">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">{t('compare')}</h2>
            <p className="text-sm text-[var(--color-ink-secondary)]">{t('planInfo')}</p>
          </div>
          <BillingIntervalPicker value={interval} onChange={setInterval} />
        </div>
        <PolicyLinks />
        {blockers.length > 0 && (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--color-warning)] p-3 text-sm"
          >
            {t('downgradeBlocked')}
            <ul>
              {blockers.map((blocker) => (
                <li key={blocker.feature}>
                  {featureLabel(blocker.feature)} · {blocker.current} / {blocker.target_limit}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => {
            const price = plan.prices?.find((p) => p.interval === interval && p.is_active);
            const samePlan = plan.id === subscription.plan_id;
            const active =
              samePlan &&
              (plan.is_default_plan || interval === subscription.interval) &&
              subscription.status !== 'trialing';
            const lower =
              plan.is_default_plan ||
              Boolean(currentPrice && price && price.amount < currentPrice.amount);
            return (
              <article
                key={plan.id}
                className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 [overflow-wrap:anywhere]"
              >
                <h3 className="font-semibold">{plan.name}</h3>
                <p className="flex-1 text-sm text-[var(--color-ink-secondary)]">
                  {labels.copy(plan.description)}
                </p>
                <p className="text-xl font-semibold tabular-nums">
                  {price ? formatVnd(price.amount) : t('unpriced')}
                </p>
                {subscription.is_default_plan &&
                  !subscription.trial_used &&
                  plan.trial_days > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => trial.mutate(plan.code)}
                    >
                      {t('trial', { plan: plan.name, days: plan.trial_days })}
                    </Button>
                  )}
                <Button
                  variant={active || lower ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={active || busy || (!price && !plan.is_default_plan)}
                  onClick={() => (lower ? downgrade.mutate(plan.code) : checkout.mutate(plan.code))}
                >
                  {active
                    ? t('currentPlan')
                    : t(lower ? 'downgrade' : 'upgrade', { plan: plan.name })}
                </Button>
              </article>
            );
          })}
        </div>
        <PlanComparison catalog={catalog.data} />
      </section>

      {add_on_packs.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">{t('packs')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {add_on_packs.map((pack) => (
              <article
                key={pack.id}
                className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-sm"
              >
                <h3 className="font-semibold">{labels.copy(pack.name)}</h3>
                <p className="flex-1 text-[var(--color-ink-secondary)]">
                  {labels.copy(pack.description)}
                </p>
                <p className="font-medium tabular-nums">
                  {formatVnd(pack.price_amount)} · {t('days', { count: pack.validity_days })}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => addOn.mutate(pack.code)}
                >
                  {t('buy')}
                </Button>
              </article>
            ))}
          </div>
        </section>
      )}
      <BillingRecords profile={billing_profile} />
    </div>
  );
}

'use client';

import type { BillingInterval, PublicPlansResponse } from '@kconnect/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCatalogLabels } from '../catalog-labels';
import { Button } from '@/components/ui';
import { billingApi } from '../api/billing.api';

const CATALOG_TTL = 60_000;

export function usePublicCatalog() {
  return useQuery({
    queryKey: ['plans', 'public'],
    queryFn: billingApi.getPublicPlans,
    staleTime: CATALOG_TTL,
    refetchInterval: CATALOG_TTL,
    refetchOnWindowFocus: true,
  });
}

export function BillingIntervalPicker({
  value,
  onChange,
}: {
  value: BillingInterval;
  onChange: (value: BillingInterval) => void;
}) {
  const t = useTranslations('billing');
  return (
    <div
      role="group"
      aria-label={t('interval')}
      className="inline-flex flex-wrap gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-1"
    >
      {(['month', 'year'] as const).map((interval) => (
        <Button
          key={interval}
          size="sm"
          variant={interval === value ? 'primary' : 'ghost'}
          aria-pressed={interval === value}
          onClick={() => onChange(interval)}
        >
          {t(interval)}
        </Button>
      ))}
    </div>
  );
}

export function PlanComparison({ catalog }: { catalog: PublicPlansResponse }) {
  const t = useTranslations('billing');
  const labels = useCatalogLabels();
  const { plans, features } = catalog;
  if (!features.length || !plans.length) return null;

  function cell(value: unknown) {
    if (value === true) return t('included');
    if (value === false) return t('excluded');
    if (value === -1 || value === 'unlimited') return t('unlimited');
    if (Array.isArray(value)) return value.map(labels.option).join(', ') || '—';
    return labels.option(String(value ?? '—'));
  }

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={t('compare')}
      className="min-w-0 max-h-96 overflow-auto rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]"
    >
      <table className="w-full text-left text-xs">
        <caption className="sr-only">{t('compare')}</caption>
        <thead className="sticky top-0 z-10 bg-[var(--color-surface-subtle)]">
          <tr>
            <th
              scope="col"
              className="sticky left-0 min-w-32 max-w-44 bg-[var(--color-surface-subtle)] p-3"
            >
              {t('feature')}
            </th>
            {plans.map((plan) => (
              <th key={plan.id} className="min-w-28 p-3" scope="col">
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {features.map((feature) => (
            <tr key={feature.key} className="border-t border-[var(--color-border)]">
              <th
                scope="row"
                className="sticky left-0 bg-[var(--color-surface)] p-3 font-medium [overflow-wrap:anywhere]"
              >
                {labels.feature(feature.key, feature.description)}
              </th>
              {plans.map((plan) => (
                <td key={plan.id} className="p-3 tabular-nums">
                  {cell(plan.entitlements[feature.key] ?? feature.default_value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

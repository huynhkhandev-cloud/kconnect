'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { BillingInterval } from '@kconnect/shared';
import { useTranslations } from 'next-intl';
import { useCatalogLabels } from '../catalog-labels';
import { Button, Skeleton } from '@/components/ui';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { formatVnd } from '../api/billing.api';
import { BillingIntervalPicker, PlanComparison, usePublicCatalog } from './PlanCatalog';

export function PublicPricingPage() {
  const [interval, setInterval] = useState<BillingInterval>('month');
  const t = useTranslations('billing');
  const labels = useCatalogLabels();
  const { data, isLoading, refetch } = usePublicCatalog();

  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 p-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="hidden h-8 w-8 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent)] font-mono text-xs text-[var(--color-ink-inverse)] sm:flex">
              KC
            </span>
            KConnect
          </Link>
          <div className="flex items-center gap-2 text-sm font-medium">
            <LanguageToggle />
            <Link href="/login" className="text-[var(--color-ink-secondary)] hover:underline">
              {t('signIn')}
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
        <div className="space-y-4 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">{t('pricing')}</h1>
          <p className="mx-auto max-w-2xl text-sm text-[var(--color-ink-secondary)]">
            {t('pricingIntro')}
          </p>
          <BillingIntervalPicker value={interval} onChange={setInterval} />
        </div>
        {isLoading ? (
          <Skeleton className="h-72 w-full" />
        ) : !data ? (
          <div role="alert" className="flex flex-wrap items-center justify-center gap-3">
            {t('loadFailed')} <Button onClick={() => void refetch()}>{t('retry')}</Button>
          </div>
        ) : data.plans.length === 0 ? (
          <p role="status">{t('empty')}</p>
        ) : (
          <>
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.plans.map((plan) => {
                const price = plan.prices?.find((p) => p.interval === interval && p.is_active);
                return (
                  <article
                    key={plan.id}
                    className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 [overflow-wrap:anywhere]"
                  >
                    <h2 className="text-lg font-semibold">{plan.name}</h2>
                    <p className="flex-1 text-sm text-[var(--color-ink-secondary)]">
                      {labels.copy(plan.description)}
                    </p>
                    <p
                      aria-live="polite"
                      aria-atomic="true"
                      className="text-2xl font-semibold tabular-nums"
                    >
                      {price ? (
                        <>
                          {formatVnd(price.amount)}{' '}
                          <span className="text-sm font-normal text-[var(--color-ink-secondary)]">
                            / {t(interval === 'month' ? 'perMonth' : 'perYear')}
                          </span>
                        </>
                      ) : (
                        t('unpriced')
                      )}
                    </p>
                    <Link
                      href="/signup"
                      className="mt-2 rounded-[var(--radius-md)] bg-[var(--color-accent)] px-3 py-2 text-center text-sm font-medium text-[var(--color-ink-inverse)]"
                    >
                      {plan.is_default_plan ? t('signUp') : t('choose', { plan: plan.name })}
                    </Link>
                  </article>
                );
              })}
            </section>
            <PlanComparison catalog={data} />
            {data.add_on_packs.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-semibold">{t('packs')}</h2>
                <div className="grid gap-4 sm:grid-cols-3">
                  {data.add_on_packs.map((pack) => (
                    <div
                      key={pack.id}
                      className="min-w-0 space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-sm [overflow-wrap:anywhere]"
                    >
                      <h3 className="font-semibold">{labels.copy(pack.name)}</h3>
                      <p className="text-[var(--color-ink-secondary)]">
                        {labels.copy(pack.description)}
                      </p>
                      <p className="font-medium tabular-nums">
                        {formatVnd(pack.price_amount)} · {t('days', { count: pack.validity_days })}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

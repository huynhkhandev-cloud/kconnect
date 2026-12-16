'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from '@/components/ui';
import { apiClient } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { usePlatformSummary } from './AdminShell';
import { useFinanceFormat } from './FinanceTable';
import { Subscriptions } from './Subscriptions';
import { Transactions } from './Transactions';
import { Invoices } from './InvoiceDetail';
import type { Report } from './finance.api';
import styles from './admin.module.css';

function Reconciliation() {
  const t = useTranslations('admin');
  const userId = useAuthStore((s) => s.user?.id);
  const { money } = useFinanceFormat();
  const [day, setDay] = useState(() =>
    new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
  );
  const report = useQuery({
    queryKey: ['admin', userId, 'reconciliation', day],
    queryFn: ({ signal }) =>
      apiClient.request<Report>('/admin/reconciliation/daily?date=' + day, { signal }),
    enabled: !!day,
    gcTime: 0,
    retry: false,
  });
  const data = report.data;
  return (
    <>
      <div className="grid max-w-sm grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <Input
          type="date"
          name="date"
          value={day}
          required
          onChange={(e) => setDay(e.target.value)}
          label={t('bankDate')}
        />
        <Button
          variant="secondary"
          disabled={!day}
          isLoading={report.isFetching}
          onClick={() => void report.refetch()}
        >
          {t('search')}
        </Button>
      </div>
      {report.isError ? (
        <p role="alert">{t('failed')}</p>
      ) : data ? (
        <section className="grid gap-4">
          <dl className={styles.metrics}>
            {(
              [
                'bank_inflow_total',
                'matched_invoice_total',
                'unmatched_tx_total',
                'overpaid_credited_total',
              ] as const
            ).map((key) => (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd className={styles.value}>{money(data[key])}</dd>
                {key === 'matched_invoice_total' && (
                  <dd className={styles.muted}>
                    {t('invoiceCount', { count: data.matched_invoice_count })}
                  </dd>
                )}
                {(key === 'bank_inflow_total' || key === 'unmatched_tx_total') && (
                  <dd className={styles.muted}>
                    {t('rows', {
                      count:
                        key === 'bank_inflow_total'
                          ? data.bank_inflow_count
                          : data.unmatched_tx_count,
                    })}
                  </dd>
                )}
              </div>
            ))}
          </dl>
          <div role={data.discrepancy_vnd ? 'alert' : 'status'} className={styles.panel}>
            <h2
              className={
                data.discrepancy_vnd ? 'text-[var(--color-danger)]' : 'text-[var(--color-success)]'
              }
            >
              {t(data.discrepancy_vnd ? 'mismatch' : 'balanced')}
            </h2>
            <p className="mt-2 text-sm">
              {t('discrepancy_vnd')} · {money(data.discrepancy_vnd)}
            </p>
          </div>
        </section>
      ) : (
        day && <Skeleton className="h-32" />
      )}
    </>
  );
}

const tabs = ['subscriptions', 'invoices', 'transactions', 'unmatchedQueue', 'reconcile'] as const;
export function Finance() {
  const t = useTranslations('admin');
  const { platform_role } = usePlatformSummary();
  const [tab, setTab] = useState<(typeof tabs)[number]>('subscriptions');
  if (platform_role === 'support')
    return (
      <p className="py-8" role="alert">
        {t('denied')}
      </p>
    );
  return (
    <div className={styles.page}>
      <h1>{t('billing')}</h1>
      <nav className={styles.workspaceNav} aria-label={t('billing')}>
        {tabs.map((key) => (
          <Button
            key={key}
            size="sm"
            variant="ghost"
            aria-pressed={key === tab}
            onClick={() => setTab(key)}
          >
            {t(key)}
          </Button>
        ))}
      </nav>
      {tab === 'subscriptions' && <Subscriptions />}
      {tab === 'invoices' && <Invoices />}
      {(tab === 'transactions' || tab === 'unmatchedQueue') && (
        <Transactions key={tab} unmatched={tab === 'unmatchedQueue'} />
      )}
      {tab === 'reconcile' && <Reconciliation />}
    </div>
  );
}

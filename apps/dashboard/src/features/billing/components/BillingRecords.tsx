'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceBillingProfile } from '@kconnect/shared';
import { Badge, Button, Input, Skeleton, useToastContext } from '@/components/ui';
import { billingApi, formatVnd } from '../api/billing.api';
import { ReceiptDownload } from './ReceiptDownload';

const fields = [
  { key: 'company_name', label: 'company', maxLength: 200 },
  { key: 'tax_code', label: 'taxCode', maxLength: 64 },
  { key: 'invoice_email', label: 'email', maxLength: 254 },
  { key: 'address', label: 'address', maxLength: 400 },
] as const;

export function BillingRecords({ profile }: { profile: WorkspaceBillingProfile }) {
  const t = useTranslations('billing');
  const { pushToast } = useToastContext();
  const client = useQueryClient();
  const [draft, setDraft] = useState<WorkspaceBillingProfile | null>(null);
  const current = draft ?? profile;
  const invoices = useQuery({
    queryKey: ['billing', 'invoices'],
    queryFn: billingApi.listInvoices,
  });

  const update = useMutation({
    mutationFn: billingApi.updateBillingProfile,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['billing', 'subscription'] });
      setDraft(null);
      pushToast({ tone: 'success', title: t('saved') });
    },
    onError: () => pushToast({ tone: 'danger', title: t('failed') }),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section className="min-w-0 space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 lg:col-span-2">
        <h2 className="font-semibold">{t('invoices')}</h2>
        {invoices.isLoading ? (
          <Skeleton className="h-24" />
        ) : !invoices.data ? (
          <div role="alert">
            {t('loadFailed')}
            <Button onClick={() => void invoices.refetch()}>{t('retry')}</Button>
          </div>
        ) : invoices.data.length === 0 ? (
          <p className="text-sm">{t('noInvoices')}</p>
        ) : (
          <div tabIndex={0} role="region" aria-label={t('invoices')} className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[var(--color-ink-secondary)]">
                  {['number', 'kind', 'total', 'status', 'action'].map((key) => (
                    <th key={key} scope="col" className="py-2 pr-3">
                      {t(key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {invoices.data.map((invoice) => (
                  <tr key={invoice.id} className="border-t border-[var(--color-border)]">
                    <th scope="row" className="whitespace-nowrap py-3 pr-3 font-mono">
                      {invoice.number}
                    </th>
                    <td className="pr-3">
                      {t(invoice.kind === 'upgrade' ? 'upgradeKind' : invoice.kind)}
                    </td>
                    <td className="whitespace-nowrap pr-3 tabular-nums">
                      {formatVnd(invoice.total)}
                    </td>
                    <td className="pr-3">
                      <Badge tone={invoice.status === 'paid' ? 'success' : 'neutral'}>
                        {t(invoice.status)}
                      </Badge>
                    </td>
                    <td>
                      {invoice.status === 'open' && (
                        <Link
                          href={'/settings/billing/invoices/' + invoice.id + '/pay'}
                          className="font-semibold text-[var(--color-accent-ink)] underline"
                        >
                          {t('pay')}
                        </Link>
                      )}
                      {invoice.status === 'paid' && <ReceiptDownload invoiceId={invoice.id} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form
        className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
        onSubmit={(event) => {
          event.preventDefault();
          update.mutate(current);
        }}
      >
        <h2 className="font-semibold">{t('profile')}</h2>
        <p className="text-sm text-[var(--color-ink-secondary)]">{t('profileInfo')}</p>
        {fields.map(({ key, label, maxLength }) => (
          <Input
            key={key}
            label={t(label)}
            type={key === 'invoice_email' ? 'email' : 'text'}
            maxLength={maxLength}
            disabled={update.isPending}
            value={current[key] ?? ''}
            onChange={(event) => setDraft({ ...current, [key]: event.target.value || null })}
          />
        ))}
        <Button type="submit" size="sm" className="w-full" disabled={!draft || update.isPending}>
          {t('save')}
        </Button>
      </form>
    </div>
  );
}

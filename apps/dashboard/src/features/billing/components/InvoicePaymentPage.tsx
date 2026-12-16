'use client';

import { PolicyLinks } from '@/features/legal/PolicyLinks';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, Copy } from 'lucide-react';
import { Badge, Button, Skeleton, useToastContext } from '@/components/ui';
import { billingApi, formatVnd } from '../api/billing.api';
import { ReceiptDownload } from './ReceiptDownload';

function countdown(expires: number, now: number) {
  const seconds = Math.max(0, Math.ceil((expires - now) / 1_000));
  return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}

export function InvoicePaymentPage({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('billing');
  const client = useQueryClient();
  const { pushToast } = useToastContext();
  const [now, setNow] = useState(() => Date.now());
  const [failedQr, setFailedQr] = useState<string | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['billing', 'invoice', invoiceId],
    queryFn: () => billingApi.getInvoiceDetails(invoiceId),
    staleTime: 0,
    gcTime: 0,
  });
  const invoice = data?.invoice;
  const { data: live } = useQuery({
    queryKey: ['billing', 'invoice-status', invoiceId],
    queryFn: () => billingApi.getInvoiceStatus(invoiceId),
    enabled: invoice?.status === 'open',
    refetchInterval: (query) =>
      query.state.data && query.state.data.status !== 'open' ? false : 5_000,
    staleTime: 0,
    gcTime: 0,
  });

  // A socket invalidation can return newer invoice details than the polling request.
  // A settled invoice must never revert to showing a payable balance.
  const status = invoice?.status === 'open' ? (live?.status ?? 'open') : invoice?.status;
  const expires = Date.parse(live?.expires_at ?? invoice?.expires_at ?? '');
  const expired = status === 'open' && expires <= now;
  const outstanding = Math.min(
    invoice?.amount_remaining ?? 0,
    live?.amount_remaining ?? Number.POSITIVE_INFINITY,
  );

  useEffect(() => {
    if (!invoice || invoice.status !== 'open' || !live) return;
    if (live.status !== 'open') {
      void client.invalidateQueries({ queryKey: ['billing'] });
    } else if (live.amount_remaining < invoice.amount_remaining) {
      // Only the server may construct the new QR after a partial transfer.
      void refetch();
    }
  }, [invoice, live, refetch, client]);

  useEffect(() => {
    if (status !== 'open' || expired) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [status, expired]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      pushToast({ tone: 'success', title: t('copied', { label }) });
    } catch {
      pushToast({ tone: 'info', title: label, description: value });
    }
  }

  if (isLoading) return <Skeleton className="mx-auto h-80 w-full max-w-3xl" />;
  if (!data || !invoice || !status) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        {t('loadFailed')}
        <Button onClick={() => void refetch()}>{t('retry')}</Button>
        <Link href="/settings/billing" className="underline">
          {t('back')}
        </Link>
      </div>
    );
  }

  const bank = data.bank_details;
  const qr = data.qr_url;
  const state = expired ? 'expired' : status;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/settings/billing"
          className="inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t('back')}
        </Link>
        <Badge tone={state === 'paid' ? 'success' : 'warning'}>{t(state)}</Badge>
      </div>
      {state === 'paid' ? (
        <section
          role="status"
          className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-success)] bg-[var(--color-success-soft)] p-6 text-center"
        >
          <CheckCircle2
            className="mx-auto h-10 w-10 text-[var(--color-success)]"
            aria-hidden="true"
          />
          <h1 className="text-xl font-semibold">{t('confirmed')}</h1>
          <p>{t('paidDetail', { number: invoice.number, amount: formatVnd(invoice.total) })}</p>
          <ReceiptDownload invoiceId={invoice.id} />
        </section>
      ) : state !== 'open' ? (
        <div role="status">
          <h1 className="text-lg font-semibold">
            {invoice.number} · {t(state)}
          </h1>
        </div>
      ) : !bank || !data.sepay_enabled ? (
        <p role="alert">{t('offline')}</p>
      ) : bank.amount !== outstanding || outstanding <= 0 ? (
        <div role="status" className="flex flex-wrap items-center gap-3">
          {t('updating')}
          <Button variant="secondary" onClick={() => void refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4">
            <div>
              <h1 className="text-lg font-semibold">{t('payTitle', { number: invoice.number })}</h1>
              <p className="text-sm text-[var(--color-ink-secondary)]">{t('instructions')}</p>
            </div>
            <div role="timer" className="flex items-center gap-2 font-mono text-sm tabular-nums">
              <Clock className="h-4 w-4" aria-hidden="true" />
              {t('countdown', { time: countdown(expires, now) })}
            </div>
          </div>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {qr && qr !== failedQr ? (
              <div className="flex min-w-0 items-center justify-center rounded-[var(--radius-md)] bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qr}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedQr(qr)}
                  alt={t('qrAlt', {
                    number: invoice.number,
                    amount: outstanding,
                    code: bank.content,
                  })}
                  className="aspect-square w-full max-w-64 object-contain"
                />
              </div>
            ) : (
              <p className="self-center text-sm">{t('qrUnavailable')}</p>
            )}
            <dl className="min-w-0 space-y-3">
              {[
                { label: t('bank'), value: bank.bank_code },
                { label: t('account'), value: bank.account_number },
                { label: t('holder'), value: bank.account_name },
                { label: t('amount'), value: String(outstanding), display: formatVnd(outstanding) },
                { label: t('content'), value: bank.content },
              ].map(({ label, value, display }) => (
                <div
                  key={label}
                  className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2"
                >
                  <dt className="text-xs text-[var(--color-ink-secondary)]">{label}</dt>
                  <dd className="flex items-center justify-between gap-2">
                    <span className="select-all font-mono text-sm font-semibold [overflow-wrap:anywhere]">
                      {display ?? value}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('copy', { label })}
                      onClick={() => void copy(label, value)}
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}
      <PolicyLinks />
    </div>
  );
}

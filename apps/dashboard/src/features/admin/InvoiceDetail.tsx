'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Dialog, Input, Skeleton } from '@/components/ui';
import { apiClient } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminActionDialog } from './AdminActionDialog';
import { FinanceTable, WorkspaceLink, useFinanceFormat } from './FinanceTable';
import type { Invoice, InvoiceData } from './finance.api';
import styles from './admin.module.css';

function InvoiceBadge({ status }: { status: Invoice['status'] }) {
  const t = useTranslations('admin');
  return (
    <Badge tone={status === 'paid' ? 'success' : status === 'open' ? 'warning' : 'neutral'}>
      {t(status === 'void' ? 'voidStatus' : status)}
    </Badge>
  );
}

type Operation =
  'void' | 'mark-paid' | 'regenerate-code' | 'extend-expiry' | 'credit-note' | 'refund';

function InvoiceActions({ invoice }: { invoice: InvoiceData }) {
  const t = useTranslations('admin');
  const { money } = useFinanceFormat();
  const [action, setAction] = useState<Operation | null>(null);
  if (invoice.kind === 'credit_note') return null;
  const open = invoice.status === 'open' || invoice.status === 'expired';
  const refunded = invoice.payments
    .filter((p) => p.direction === 'out')
    .reduce((sum, p) => sum + p.amount, 0);
  const available = invoice.total - refunded;
  const settled = invoice.status === 'paid' && invoice.applied_to_subscription_at && available > 0;
  const button = (op: Operation) => (
    <Button type="button" size="sm" variant="secondary" onClick={() => setAction(op)}>
      {t(op)}
    </Button>
  );
  const credit = action === 'credit-note' || action === 'refund';
  return (
    <>
      {settled && (
        <p className={styles.muted}>
          {t('creditAvailable')} · {money(available)}
        </p>
      )}
      <div className={styles.actions}>
        {open && (
          <>
            {invoice.amount_remaining > 0 && button('mark-paid')}
            {button('regenerate-code')}
            {button('extend-expiry')}
            {invoice.amount_paid === 0 && button('void')}
          </>
        )}
        {settled && (
          <>
            {button('credit-note')}
            {button('refund')}
          </>
        )}
      </div>
      {action && (
        <AdminActionDialog
          title={t(action)}
          description={invoice.number + ' · ' + invoice.workspace_id}
          path={'invoices/' + invoice.id + '/' + action}
          close={() => setAction(null)}
          elevated={action === 'refund'}
          fields={(form) => {
            const body: Record<string, unknown> = {};
            if (credit) body.amount = Number(form.get('amount'));
            if (action === 'extend-expiry') body.days = Number(form.get('days'));
            if (form.has('reference')) body.reference = form.get('reference');
            return body;
          }}
        >
          <p>{t(action + 'Hint')}</p>
          <strong>
            {t(credit ? 'creditAvailable' : 'remaining')} ·{' '}
            {money(credit ? available : invoice.amount_remaining)}
          </strong>
          {credit && (
            <Input
              type="number"
              name="amount"
              required
              min={1}
              max={available}
              label={t('transferAmount')}
            />
          )}
          {action === 'extend-expiry' && (
            <Input type="number" name="days" label={t('days')} required min={1} max={365} />
          )}
          {(action === 'refund' || action === 'mark-paid') && (
            <Input name="reference" required maxLength={120} label={t('reference')} />
          )}
        </AdminActionDialog>
      )}
    </>
  );
}

export function InvoiceDetail({ id, close }: { id: string; close: () => void }) {
  const t = useTranslations('admin');
  const { money, date } = useFinanceFormat();
  const userId = useAuthStore((s) => s.user?.id);
  const query = useQuery({
    queryKey: ['admin', userId, 'invoice', id],
    queryFn: ({ signal }) => apiClient.request<InvoiceData>('/admin/invoices/' + id, { signal }),
    retry: false,
    gcTime: 0,
  });
  const invoice = query.data;
  return (
    <Dialog
      open
      title={invoice?.number ?? t('invoice')}
      description={id}
      className="max-h-[92dvh] max-w-2xl! overflow-y-auto [overflow-wrap:anywhere]"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {query.isError ? (
        <div role="alert">
          {t('failed')}
          <Button onClick={() => void query.refetch()}>{t('retry')}</Button>
        </div>
      ) : !invoice ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="grid grid-cols-1 gap-4 text-sm">
          <div className={styles.actions}>
            <InvoiceBadge status={invoice.status} />
            <WorkspaceLink id={invoice.workspace_id} />
          </div>
          <dl>
            <div className={styles.line}>
              <dt>{t('paymentCode')}</dt>
              <dd>{invoice.payment_code}</dd>
            </div>
            <div className={styles.line}>
              <dt>{t('expiry')}</dt>
              <dd>{date(invoice.expires_at)}</dd>
            </div>
            {invoice.void_reason && (
              <div className={styles.line}>
                <dt>{t('voidStatus')}</dt>
                <dd>{invoice.void_reason}</dd>
              </div>
            )}
            {invoice.lines.map((line, i) => (
              <div key={i} className={styles.line}>
                <dt>
                  {line.description} × {line.quantity}
                </dt>
                <dd>{money(line.amount)}</dd>
              </div>
            ))}
            {(
              [
                ['discount_total', 'discount'],
                ['tax_total', 'tax'],
                ['credit_applied', 'appliedCredit'],
                ['total', 'total'],
                ['amount_paid', 'receivedAmount'],
                ['amount_remaining', 'remaining'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className={styles.line}>
                <dt>{t(label)}</dt>
                <dd className="font-medium">{money(invoice[key])}</dd>
              </div>
            ))}
          </dl>
          <InvoiceActions invoice={invoice} />
          {!!invoice.payments.length && (
            <section>
              <h3 className="mb-1 font-semibold">{t('payments')}</h3>
              {invoice.payments.map((payment) => (
                <div key={payment.id} className={styles.line}>
                  <div>
                    <p>
                      {t(payment.method)} · {t(payment.direction)}
                    </p>
                    <span className={styles.muted}>
                      {date(payment.paid_at)} {payment.reference}
                    </span>
                  </div>
                  <strong className="whitespace-nowrap">{money(payment.amount)}</strong>
                </div>
              ))}
            </section>
          )}
          {!!invoice.transactions.length && (
            <section>
              <h3 className="font-semibold">{t('transactions')}</h3>
              {invoice.transactions.map((tx) => (
                <div key={tx.id} className={styles.line}>
                  <div>
                    SePay {tx.sepay_id} · {t(tx.status)}
                    <p className={styles.muted}>
                      {tx.content} · {date(tx.transaction_date)}
                    </p>
                  </div>
                  <strong className="whitespace-nowrap">{money(tx.transfer_amount)}</strong>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function Invoices() {
  const t = useTranslations('admin');
  const { date, money } = useFinanceFormat();
  const [id, setId] = useState('');
  return (
    <>
      <FinanceTable<Invoice>
        path="invoices"
        headers={[
          'invoice',
          'status',
          'total',
          'remaining',
          'paymentCode',
          'workspace',
          'amountDue',
        ]}
        row={(invoice) => (
          <>
            <td>
              <Button size="sm" variant="secondary" onClick={() => setId(invoice.id)}>
                {invoice.number}
              </Button>
              <div className={'mt-1 ' + styles.muted}>
                {t(invoice.kind === 'subscription' ? 'planInvoice' : invoice.kind)}
              </div>
            </td>
            <td>
              <InvoiceBadge status={invoice.status} />
            </td>
            <td>{money(invoice.total)}</td>
            <td>{money(invoice.amount_remaining)}</td>
            <td>{invoice.payment_code}</td>
            <td>
              <WorkspaceLink id={invoice.workspace_id} />
            </td>
            <td>{date(invoice.due_at)}</td>
          </>
        )}
      />
      {id && <InvoiceDetail id={id} close={() => setId('')} />}
    </>
  );
}

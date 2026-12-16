'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminActionDialog } from './AdminActionDialog';
import { FinanceTable, useFinanceFormat, WorkspaceLink } from './FinanceTable';
import { InvoiceDetail } from './InvoiceDetail';
import { loadRows, type Invoice, type BankTransfer } from './finance.api';
import { loadWorkspaces, defaults } from './workspaces.api';
import styles from './admin.module.css';

type Resolution = { tx: BankTransfer; action: 'assign' | 'credit' | 'ignore' };

function ResolveTransfer({ resolution, close }: { resolution: Resolution; close: () => void }) {
  const { tx, action } = resolution;
  const userId = useAuthStore((s) => s.user?.id);
  const t = useTranslations('admin');
  const { money } = useFinanceFormat();
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const invoice = action === 'assign';
  const target = useQuery({
    queryKey: ['admin', userId, 'resolution', action, search],
    gcTime: 0,
    retry: false,
    enabled: action !== 'ignore',
    queryFn: async ({ signal }) => {
      if (invoice) {
        const rows = await loadRows<Invoice>(
          'invoices',
          search ? { code: search } : { status: 'open' },
          1,
          signal,
        );
        return rows
          .filter(
            (item) =>
              item.kind !== 'credit_note' &&
              ['open', 'expired'].includes(item.status) &&
              item.amount_remaining > 0,
          )
          .map((item) => ({
            id: item.id,
            label: item.number + ' · ' + money(item.amount_remaining),
            detail: item.payment_code + ' · ' + item.workspace_id,
          }));
      }
      const { items } = await loadWorkspaces({ ...defaults, q: search }, 1, 25, signal);
      return items
        .filter((ws) => !ws.purge_after)
        .map((ws) => ({ id: ws.id, label: ws.name + ' · ' + ws.slug, detail: ws.id }));
    },
  });
  const destination = target.data?.find((row) => row.id === selected);
  const lookup = () => {
    setSearch(filter.trim());
    setSelected('');
  };
  return (
    <AdminActionDialog
      title={t(action)}
      description={'SePay ' + tx.sepay_id + ' · ' + money(tx.transfer_amount)}
      path={'payment-transactions/' + tx.id + '/' + action}
      close={close}
      disabled={action !== 'ignore' && (!destination || target.isError || filter.trim() !== search)}
      fields={() =>
        destination ? { [invoice ? 'invoice_id' : 'workspace_id']: destination.id } : {}
      }
    >
      <p>{tx.content}</p>
      <p>{t(action + 'Hint')}</p>
      {action !== 'ignore' && (
        <>
          <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Input
              label={t(invoice ? 'invoiceFilter' : 'nameEmail')}
              maxLength={invoice ? 64 : 120}
              name="target"
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  lookup();
                }
              }}
            />
            <Button variant="secondary" type="button" onClick={lookup}>
              {t('search')}
            </Button>
          </div>
          {target.isError ? (
            <p role="alert">
              {t('failed')}
              <Button type="button" onClick={() => void target.refetch()}>
                {t('retry')}
              </Button>
            </p>
          ) : !target.data ? (
            <Skeleton className="h-16" />
          ) : !target.data.length ? (
            <p>{t('noMatch')}</p>
          ) : (
            <fieldset className="max-h-44 min-w-0 space-y-1 overflow-y-auto">
              <legend className="font-medium">{t(invoice ? 'invoice' : 'workspace')}</legend>
              {target.data.map((row) => (
                <label
                  key={row.id}
                  className="flex cursor-pointer items-center gap-3 rounded-md border border-[var(--color-border)] p-2"
                >
                  <input
                    type="radio"
                    name="selected"
                    value={row.id}
                    checked={selected === row.id}
                    onChange={() => setSelected(row.id)}
                  />
                  <span>
                    {row.label}
                    <span className={'block ' + styles.muted}>{row.detail}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {destination && target.data && target.data.length > 1 && (
            <strong>
              {destination.label} · {destination.detail}
            </strong>
          )}
        </>
      )}
    </AdminActionDialog>
  );
}

export function Transactions({ unmatched }: { unmatched: boolean }) {
  const t = useTranslations('admin');
  const { date, money } = useFinanceFormat();
  const [edit, setEdit] = useState<Resolution | null>(null);
  const [invoice, setInvoice] = useState('');
  return (
    <>
      <FinanceTable<BankTransfer>
        path="payment-transactions"
        unmatched={unmatched}
        headers={[
          'bankTransaction',
          'transferAmount',
          'status',
          'content',
          'actions',
          'workspace',
          'source',
        ]}
        row={(tx) => (
          <>
            <td>
              <strong>SePay {tx.sepay_id}</strong>
              <div className={styles.muted}>{date(tx.transaction_date)}</div>
            </td>
            <td>
              {money(tx.transfer_amount)}
              <div className={styles.muted}>{t(tx.transfer_type)}</div>
            </td>
            <td>{t(tx.status)}</td>
            <td className="max-w-56 whitespace-normal! [overflow-wrap:anywhere]">
              {tx.code && <strong>{tx.code}</strong>}
              <div>{tx.content}</div>
            </td>
            <td>
              <div className={styles.actions}>
                {tx.status === 'unmatched' &&
                  tx.transfer_type === 'in' &&
                  (['assign', 'credit', 'ignore'] as const).map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant="secondary"
                      onClick={() => setEdit({ tx, action })}
                    >
                      {t(action)}
                    </Button>
                  ))}
                {tx.invoice_id && (
                  <Button size="sm" variant="ghost" onClick={() => setInvoice(tx.invoice_id!)}>
                    {t('invoice')}
                  </Button>
                )}
              </div>
            </td>
            <td>{tx.workspace_id ? <WorkspaceLink id={tx.workspace_id} /> : '—'}</td>
            <td>{tx.source}</td>
          </>
        )}
      />
      {edit && <ResolveTransfer resolution={edit} close={() => setEdit(null)} />}
      {invoice && <InvoiceDetail id={invoice} close={() => setInvoice('')} />}
    </>
  );
}

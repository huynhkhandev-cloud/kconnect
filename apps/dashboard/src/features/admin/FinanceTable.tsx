'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import {
  INVOICE_STATUSES,
  PAYMENT_TX_STATUSES,
  SUBSCRIPTION_STATUSES,
  type PlanDto,
} from '@kconnect/shared';
import { Download, Search } from 'lucide-react';
import { Input, Button, Skeleton } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { loadRows, exportTransfers, pageSize, type Filters } from './finance.api';
import styles from './admin.module.css';

export function useFinanceFormat() {
  const fmt = useFormatter();
  return {
    money: (amount: number) => fmt.number(amount) + ' ₫',
    date: (value: string | null) =>
      value
        ? fmt.dateTime(new Date(value), {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: 'Asia/Ho_Chi_Minh',
          })
        : '—',
  };
}

export function WorkspaceLink({ id }: { id: string }) {
  return (
    <Link className={styles.dataLink} href={'/admin/workspaces/' + id}>
      {id}
    </Link>
  );
}

const statuses = {
  subscriptions: SUBSCRIPTION_STATUSES,
  invoices: INVOICE_STATUSES,
  'payment-transactions': PAYMENT_TX_STATUSES,
};

export function FinanceTable<Row extends { id: string }>({
  path,
  headers,
  row,
  plans,
  unmatched = false,
}: {
  path: keyof typeof statuses;
  headers: string[];
  row: (data: Row) => ReactNode;
  plans?: PlanDto[];
  unmatched?: boolean;
}) {
  const t = useTranslations('admin');
  const userId = useAuthStore((s) => s.user?.id);
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const tx = path === 'payment-transactions';
  const applied = unmatched ? { ...filters, status: 'unmatched' } : filters;
  const list = useQuery({
    queryKey: ['admin', userId, path, applied, page],
    queryFn: ({ signal }) => loadRows<Row>(path, applied, page, signal),
    retry: false,
    gcTime: 0,
  });
  const csv = useMutation({ mutationFn: exportTransfers });
  const rows = list.data;
  return (
    <>
      <form
        className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:[&>div]:w-auto lg:[&>div]:grow"
        onReset={() => {
          setFilters({});
          setPage(1);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const values: Filters = {};
          new FormData(e.currentTarget).forEach((value, key) => {
            if (typeof value === 'string' && value.trim()) values[key] = value.trim();
          });
          setFilters(values);
          setPage(1);
        }}
      >
        {!unmatched && (
          <label className={styles.field}>
            {t('status')}
            <select name="status">
              <option value="">{t('allStatuses')}</option>
              {statuses[path].map((status) => (
                <option key={status} value={status}>
                  {t(status === 'void' ? 'voidStatus' : status)}
                </option>
              ))}
            </select>
          </label>
        )}
        {plans && (
          <label className={styles.field}>
            {t('plan')}
            <select name="plan_id">
              <option value="">{t('allPlans')}</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {path !== 'subscriptions' && (
          <Input
            name="code"
            type="search"
            maxLength={64}
            label={t(tx ? 'paymentCode' : 'invoiceFilter')}
          />
        )}
        {!unmatched && (
          <Input
            label={t('workspaceId')}
            type="search"
            name="workspace_id"
            pattern="[a-fA-F0-9]{24}"
            maxLength={24}
          />
        )}
        {tx && (
          <>
            <Input name="date" label={t('bankDate')} type="date" />
            <Input name="amount" label={t('transferAmount')} type="number" min={0} />
          </>
        )}
        <div className={styles.actions}>
          <Button type="submit" leftIcon={<Search size={15} />}>
            {t('search')}
          </Button>
          <Button type="reset" variant="secondary">
            {t('reset')}
          </Button>
          {tx && (
            <Button
              type="button"
              leftIcon={<Download size={15} />}
              variant="secondary"
              disabled={!rows?.length}
              isLoading={csv.isPending}
              onClick={() => csv.mutate(applied)}
            >
              {t('download')}
            </Button>
          )}
        </div>
      </form>
      {csv.isError && <p role="alert">{t('exportFailed')}</p>}
      {list.isError ? (
        <div role="alert">
          {t('failed')}
          <Button variant="ghost" onClick={() => void list.refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : !rows ? (
        <Skeleton className="h-44" />
      ) : (
        <div className={styles.panel} style={{ padding: 0 }}>
          <div
            role="region"
            tabIndex={0}
            aria-label={t(tx ? 'transactions' : path)}
            className={styles.tableScroll}
          >
            <table className={styles.table}>
              <thead>
                <tr>
                  {headers.map((key) => (
                    <th key={key} scope="col">
                      {t(key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={item.id}>{row(item)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p className="p-5 text-sm">{t('noMatch')}</p>}
        </div>
      )}
      {(page > 1 || rows?.length === pageSize) && (
        <div className={styles.actions}>
          <Button
            size="sm"
            variant="secondary"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {t('previous')}
          </Button>
          <span className={styles.muted}>{t('pageNumber', { page })}</span>
          <Button
            size="sm"
            variant="secondary"
            disabled={rows?.length !== pageSize}
            onClick={() => setPage(page + 1)}
          >
            {t('next')}
          </Button>
        </div>
      )}
    </>
  );
}

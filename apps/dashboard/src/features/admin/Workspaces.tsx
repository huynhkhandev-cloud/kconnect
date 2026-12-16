'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { BookmarkPlus, Download, Search, X } from 'lucide-react';
import { Badge, Button, Input, Skeleton, useToastContext } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import {
  defaults,
  exportWorkspaces,
  loadPlans,
  loadWorkspaces,
  type Filters,
  type Workspace,
} from './workspaces.api';
import styles from './admin.module.css';

const states = ['active', 'trialing', 'past_due', 'suspended', 'deleted'];

export function Status({ workspace }: { workspace: Workspace }) {
  const t = useTranslations('admin');
  const tone = {
    active: 'success',
    trialing: 'info',
    past_due: 'warning',
    suspended: 'warning',
    deleted: 'danger',
  } as const;
  return (
    <Badge tone={tone[workspace.status]}>
      {t(workspace.archived_at && workspace.status === 'suspended' ? 'archived' : workspace.status)}
    </Badge>
  );
}

function readSaved(key: string): Filters[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(rows))
      return rows
        .filter(
          (row: unknown): row is Filters =>
            !!row &&
            typeof row === 'object' &&
            Object.keys(defaults).every(
              (k) => typeof (row as Record<string, unknown>)[k] === 'string',
            ),
        )
        .map(({ q, plan_code, status }) => ({ q, plan_code, status }))
        .slice(0, 10);
  } catch {
    return [];
  }
  return [];
}
function SavedFilters({
  userId,
  current,
  apply,
}: {
  userId: string;
  current: Filters;
  apply: (filter: Filters) => void;
}) {
  const key = 'kconnect:admin:workspace-filters:' + userId;
  const [saved, setSaved] = useState(() => readSaved(key));
  const { pushToast } = useToastContext();
  const t = useTranslations('admin');
  const describe = (f: Filters) =>
    [f.q, f.plan_code, states.includes(f.status) ? t(f.status) : ''].filter(Boolean).join(' · ');
  const persist = (items: Filters[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      setSaved(items);
    } catch {
      pushToast({ tone: 'danger', title: t('saveFailed') });
    }
  };
  return (
    <div className={styles.actions} aria-label={t('savedFilters')} role="group">
      <Button
        size="sm"
        variant="ghost"
        disabled={
          !describe(current) || saved.some((row) => JSON.stringify(row) === JSON.stringify(current))
        }
        onClick={() => persist([current, ...saved].slice(0, 10))}
        leftIcon={<BookmarkPlus size={15} />}
      >
        {t('saveFilter')}
      </Button>
      {saved.map((row) => (
        <div
          className="flex max-w-full items-center rounded-md border border-[var(--color-border)]"
          key={JSON.stringify(row)}
        >
          <button className="cursor-pointer truncate px-2 text-sm" onClick={() => apply(row)}>
            {describe(row)}
          </button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('removeFilter') + ' ' + describe(row)}
            onClick={() => persist(saved.filter((entry) => entry !== row))}
          >
            <X size={14} />
          </Button>
        </div>
      ))}
    </div>
  );
}

export function Workspaces() {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const userId = useAuthStore((state) => state.user?.id);
  const [filters, setFilters] = useState(defaults);
  const [draft, setDraft] = useState(defaults);
  const [page, setPage] = useState(1);
  const { pushToast } = useToastContext();
  const { data, isError, refetch } = useQuery({
    queryKey: ['admin', userId, 'workspaces', filters, page],
    queryFn: ({ signal }) => loadWorkspaces(filters, page, 25, signal),
    retry: false,
    gcTime: 0,
  });
  const plans = useQuery({ queryKey: ['admin', userId, 'plans'], queryFn: loadPlans });
  const csv = useMutation({
    mutationFn: exportWorkspaces,
    onError: () => pushToast({ tone: 'danger', title: t('exportFailed') }),
  });
  const apply = (value: Filters) => {
    setDraft(value);
    setFilters({ ...value, q: value.q.trim() });
    setPage(1);
  };
  const date = (value: string | null) =>
    value
      ? fmt.dateTime(new Date(value), { dateStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh' })
      : '—';
  return (
    <div className={styles.page}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1>
          {t('workspaces')}{' '}
          {data && <span className={styles.muted}>({fmt.number(data.total)})</span>}
        </h1>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => csv.mutate(filters)}
          isLoading={csv.isPending}
          disabled={!data?.total}
          leftIcon={<Download size={15} />}
        >
          {t('download')}
        </Button>
      </div>
      <section className={styles.panel}>
        <form
          className={styles.filters}
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <Input
            name="q"
            label={t('find')}
            placeholder={t('nameEmail')}
            type="search"
            maxLength={254}
            value={draft.q}
            onChange={(e) => setDraft({ ...draft, q: e.target.value })}
          />
          <label className={styles.field}>
            {t('plan')}
            <select
              name="plan_code"
              value={draft.plan_code}
              onChange={(e) => setDraft({ ...draft, plan_code: e.target.value })}
            >
              <option value="">{t('allPlans')}</option>
              {plans.data?.map((plan) => (
                <option key={plan.id} value={plan.code}>
                  {plan.name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            {t('status')}
            <select
              name="status"
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            >
              <option value="">{t('allStatuses')}</option>
              {states.map((value) => (
                <option key={value} value={value}>
                  {t(value)}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.actions}>
            <Button type="submit" leftIcon={<Search size={16} />}>
              {t('search')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => apply(defaults)}>
              {t('reset')}
            </Button>
          </div>
        </form>
        {userId && (
          <div className="mt-3">
            <SavedFilters key={userId} userId={userId} current={filters} apply={apply} />
          </div>
        )}
      </section>
      {isError ? (
        <div role="alert">
          {t('failed')} <Button onClick={() => void refetch()}>{t('retry')}</Button>
        </div>
      ) : !data ? (
        <Skeleton className="h-44" />
      ) : !data.items.length ? (
        <p className={styles.panel}>{t('noMatch')}</p>
      ) : (
        <section className={styles.panel} style={{ padding: 0 }}>
          <div
            className={styles.tableScroll}
            role="region"
            aria-label={t('workspaces')}
            tabIndex={0}
          >
            <table className={styles.table}>
              <thead>
                <tr>
                  {['workspace', 'owner', 'plan', 'status', 'created', 'lastLogin', 'peak'].map(
                    (key) => (
                      <th scope="col" key={key}>
                        {t(key)}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link href={'/admin/workspaces/' + row.id} className={styles.dataLink}>
                        {row.name}
                      </Link>
                      {row.name !== row.slug && <div className={styles.muted}>{row.slug}</div>}
                    </td>
                    <td>{row.owner_email ?? '—'}</td>
                    <td className="capitalize">{row.plan_code ?? '—'}</td>
                    <td>
                      <Status workspace={row} />
                    </td>
                    <td>{date(row.created_at)}</td>
                    <td>{date(row.last_login_at)}</td>
                    <td>
                      <div className="flex min-w-28 items-center gap-3">
                        <div className={styles.bar}>
                          <span
                            style={{
                              width: Math.min(100, row.usage_percent) + '%',
                              backgroundColor:
                                row.usage_percent >= 100 ? 'var(--color-danger)' : undefined,
                            }}
                          />
                        </div>
                        {row.usage_percent}%
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] p-3">
            <span className={styles.muted}>
              {t('range', {
                start: (page - 1) * data.limit + 1,
                end: Math.min(page * data.limit, data.total),
                total: data.total,
              })}
            </span>
            <div className={styles.actions}>
              <Button
                variant="secondary"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page * data.limit >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {t('next')}
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

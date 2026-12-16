'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button, Input, Skeleton, Dialog } from '@/components/ui';
import { apiClient } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useFinanceFormat } from './FinanceTable';
import { exportCsv } from './admin.api';
import { usePlatformSummary } from './AdminShell';
import styles from './admin.module.css';

type Entry = {
  _id: string;
  created_at: string;
  actor_user_id: string;
  platform_role: string;
  action: string;
  target_id: string;
  workspace_id: string | null;
  reason: string;
  request_id: string;
  ip: string | null;
  user_agent: string | null;
  before: unknown;
  after: unknown;
};
export function AdminAudit() {
  const t = useTranslations('admin');
  const { date } = useFinanceFormat();
  const superAdmin = usePlatformSummary().platform_role === 'super_admin';
  const userId = useAuthStore((s) => s.user?.id);
  const [filter, setFilter] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [entry, setEntry] = useState<Entry | null>(null);
  const limit = 25;
  const params = new URLSearchParams(filter);
  params.set('limit', String(limit));
  if (pages.length) params.set('cursor', pages.at(-1)!);
  const search = params.toString();
  const logs = useQuery({
    queryKey: ['admin', userId, 'audit', search],
    queryFn: ({ signal }) => apiClient.request<Entry[]>('/admin/audit-logs?' + search, { signal }),
    retry: false,
    gcTime: 0,
  });
  const rows = logs.data;
  const last = rows?.at(-1);
  const csv = useMutation({
    mutationFn: () => {
      const query = new URLSearchParams(search);
      // Keep this page stable when the export request generates its own audit record.
      if (rows?.length) query.set('cursor', rows[0]!.created_at + '|' + rows[0]!._id);
      return exportCsv('/admin/audit-logs/export?' + query.toString(), 'platform-audit.csv');
    },
  });
  function apply(filters: string) {
    setFilter(filters);
    setPages([]);
  }
  return (
    <>
      {!superAdmin && <h2>{t('myActions')}</h2>}
      <form
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4"
        onReset={() => apply('')}
        onSubmit={(event) => {
          event.preventDefault();
          const values = new URLSearchParams();
          new FormData(event.currentTarget).forEach((value, key) => {
            if (typeof value === 'string' && value.trim()) values.set(key, value.trim());
          });
          apply(values.toString());
        }}
      >
        <Input name="action" label={t('eventName')} maxLength={128} placeholder="users.disable" />
        <Input name="workspace_id" label={t('workspaceId')} pattern="[a-fA-F0-9]{24}" />
        {superAdmin && (
          <Input name="actor_user_id" label={t('actorId')} pattern="[a-fA-F0-9]{24}" />
        )}
        <div className={styles.actions}>
          <Button type="submit">{t('search')}</Button>
          <Button type="reset" variant="secondary">
            {t('reset')}
          </Button>
        </div>
      </form>
      {logs.isError ? (
        <p role="alert">
          {t('failed')}
          <Button onClick={() => void logs.refetch()}>{t('retry')}</Button>
        </p>
      ) : !rows ? (
        <Skeleton className="h-32" />
      ) : (
        <>
          <div className={styles.panel} style={{ padding: 0 }}>
            <div
              className={styles.tableScroll}
              role="region"
              aria-label={t('platformLog')}
              tabIndex={0}
            >
              <table className={styles.table}>
                <thead>
                  <tr>
                    {['time', 'eventName', 'actorId', 'target', 'workspaceId', 'reason'].map(
                      (key) => (
                        <th key={key} scope="col">
                          {t(key)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item) => (
                    <tr key={item._id}>
                      <td>{date(item.created_at)}</td>
                      <td>
                        <Button
                          className="max-w-72 break-all whitespace-normal!"
                          variant="secondary"
                          size="sm"
                          onClick={() => setEntry(item)}
                        >
                          {item.action}
                        </Button>
                      </td>
                      <td>
                        {item.actor_user_id}
                        <p className={styles.muted}>{item.platform_role}</p>
                      </td>
                      <td>{item.target_id || '—'}</td>
                      <td>{item.workspace_id ?? '—'}</td>
                      <td className="min-w-48 whitespace-normal! [overflow-wrap:anywhere]">
                        {item.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <p className="p-5">{t('noMatch')}</p>}
            </div>
          </div>
          <div className={styles.actions}>
            <Button
              size="sm"
              variant="secondary"
              disabled={!pages.length}
              onClick={() => setPages(pages.slice(0, -1))}
            >
              {t('previous')}
            </Button>
            <span className={styles.muted}>{t('pageNumber', { page: pages.length + 1 })}</span>
            <Button
              size="sm"
              variant="secondary"
              disabled={rows.length < limit}
              onClick={() => {
                if (last) setPages([...pages, last.created_at + '|' + last._id]);
              }}
            >
              {t('next')}
            </Button>
            {superAdmin && (
              <Button
                size="sm"
                disabled={!rows.length}
                isLoading={csv.isPending}
                onClick={() => csv.mutate()}
              >
                {t('exportPage')}
              </Button>
            )}
          </div>
          {csv.isError && <p role="alert">{t('exportFailed')}</p>}
        </>
      )}
      {entry && (
        <Dialog
          open
          title={entry.action}
          description={entry.created_at}
          onOpenChange={(open) => {
            if (!open) setEntry(null);
          }}
          className="max-h-[90dvh] max-w-3xl! overflow-y-auto text-sm [overflow-wrap:anywhere]"
        >
          <dl>
            <div className={styles.line}>
              <dt>{t('actorId')}</dt>
              <dd>
                {entry.actor_user_id} · {entry.platform_role}
              </dd>
            </div>
            <div className={styles.line}>
              <dt>{t('target')}</dt>
              <dd>{entry.target_id || '—'}</dd>
            </div>
            <div className={styles.line}>
              <dt>{t('workspaceId')}</dt>
              <dd>{entry.workspace_id ?? '—'}</dd>
            </div>
            <div className={styles.line}>
              <dt>{t('reason')}</dt>
              <dd>{entry.reason}</dd>
            </div>
            <div className={styles.line}>
              <dt>{t('requestId')}</dt>
              <dd>{entry.request_id}</dd>
            </div>
            <div className={styles.line}>
              <dt>IP</dt>
              <dd>{entry.ip}</dd>
            </div>
            <div className={styles.line}>
              <dt>User-Agent</dt>
              <dd>{entry.user_agent}</dd>
            </div>
          </dl>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(['before', 'after'] as const).map((key) => (
              <section className="min-w-0" key={key}>
                <h3 className="mb-2 font-semibold">{t(key)}</h3>
                <pre className="rounded-md bg-[var(--color-surface-subtle)] p-3 text-xs whitespace-pre-wrap">
                  {JSON.stringify(entry[key], null, 2) ?? '—'}
                </pre>
              </section>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}

'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { ArrowLeft, Download } from 'lucide-react';
import { Badge, Button, Skeleton } from '@/components/ui';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/lib/http/api.client';
import { saveFile } from './admin.api';
import { scope, type Archive, type WorkspaceData } from './workspaces.api';
import { usePlatformSummary } from './AdminShell';
import { Status } from './Workspaces';
import { SupportSessionForm } from './SupportSessionForm';
import { WorkspaceAction, type Action } from './WorkspaceAction';
import styles from './admin.module.css';

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  const t = useTranslations('admin');
  return rows.length ? (
    <dl>
      {rows.map(([name, value], index) => (
        <div className={styles.line} key={name + index}>
          <dt className="[overflow-wrap:anywhere]">{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  ) : (
    <p className={'mt-3 ' + styles.muted}>{t('empty')}</p>
  );
}

function ArchiveDownload({ workspaceId, archiveId }: { workspaceId: string; archiveId: string }) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const path = scope + workspaceId + '/exports/' + archiveId;
  const archive = useQuery({
    queryKey: ['admin', 'exports', workspaceId, archiveId],
    queryFn: ({ signal }) => apiClient.request<Archive>(path, { signal }),
    refetchInterval: (query) =>
      ['ready', 'failed'].includes(query.state.data?.status ?? '') ? false : 3000,
    retry: false,
    gcTime: 0,
  });
  const download = useMutation({
    mutationFn: async () => {
      const zip = await apiClient.download(path + '/download', 'application/zip');
      saveFile(zip, 'workspace-' + workspaceId + '.zip');
    },
  });
  const failed = archive.isError || archive.data?.status === 'failed' || download.isError;
  return (
    <div className={styles.panel} role="status">
      {failed ? (
        t('archiveFailed')
      ) : archive.data?.status === 'ready' ? (
        <div className={styles.actions}>
          <Button
            onClick={() => download.mutate()}
            isLoading={download.isPending}
            leftIcon={<Download size={16} />}
          >
            {t('downloadZip')}
          </Button>
          {archive.data.expires_at && (
            <span className={styles.muted}>
              {t('expires', {
                time: fmt.dateTime(new Date(archive.data.expires_at), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </span>
          )}
        </div>
      ) : (
        t('archiveRunning')
      )}
    </div>
  );
}

function Quotas({ data }: { data: WorkspaceData }) {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  const fmt = useFormatter();
  const usage = data.usage;
  const rows = [
    ...usage.gauges.map((item) => ({ ...item, used: item.current })),
    ...usage.meters.map((item) => ({ ...item, limit: item.granted })),
  ];
  return (
    <div className={styles.panel} style={{ padding: 0 }}>
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={t('quotas')}>
        <table className={styles.table}>
          <thead>
            <tr>
              {['feature', 'used', 'limit', 'ratio'].map((label) => (
                <th scope="col" key={label}>
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.feature}>
                <td>{labels.feature(row.feature)}</td>
                <td>{fmt.number(row.used)}</td>
                <td>{row.unlimited ? t('noLimit') : fmt.number(row.limit)}</td>
                <td>
                  {row.percent === null ? (
                    '—'
                  ) : (
                    <div className="flex min-w-32 items-center gap-3">
                      <div className={styles.bar}>
                        <span style={{ width: Math.min(row.percent, 100) + '%' }} />
                      </div>
                      {row.percent}%
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WorkspaceDetail({ id }: { id: string }) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const labels = useCatalogLabels();
  const userId = useAuthStore((state) => state.user?.id);
  const { platform_role: role } = usePlatformSummary();
  const admin = role === 'super_admin';
  const finance = role === 'finance';
  const [tab, setTab] = useState('details');
  const [action, setAction] = useState<Action | null>(null);
  const [archiveId, setArchiveId] = useState('');
  const { data, isError, refetch } = useQuery({
    queryKey: ['admin', userId, 'workspaces', id, role],
    queryFn: ({ signal }) => apiClient.request<WorkspaceData>(scope + id, { signal }),
    gcTime: 0,
    retry: false,
  });
  const back = (
    <Link
      className={'flex w-fit items-center gap-2 text-sm ' + styles.dataLink}
      href="/admin/workspaces"
    >
      <ArrowLeft size={16} />
      {t('workspaces')}
    </Link>
  );
  if (isError)
    return (
      <div className={styles.page}>
        {back}
        <div role="alert">
          {t('failed')} <Button onClick={() => void refetch()}>{t('retry')}</Button>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className={styles.page}>
        {back}
        <Skeleton className="h-52" />
      </div>
    );
  const { workspace: ws, members, subscription, usage, channels, teams } = data;
  const owner = members.find((m) => m.role === 'owner');
  const deleted = ws.status === 'deleted';
  const suspended = ws.status === 'suspended';
  const tabs = [
    'details',
    'members',
    'subscription',
    'quotas',
    ...(!finance ? ['resources'] : []),
    'audit',
    ...(admin ? ['danger'] : []),
  ];
  const date = (value?: string | null) =>
    value
      ? fmt.dateTime(new Date(value), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'Asia/Ho_Chi_Minh',
        })
      : '—';
  const button = (op: Action, danger = false) => (
    <Button
      type="button"
      key={op}
      size="sm"
      variant={danger ? 'danger' : 'secondary'}
      onClick={() => setAction(op)}
    >
      {t(op)}
    </Button>
  );
  const canBill = (finance || admin) && !deleted;
  const cards = 'grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2';
  return (
    <div className={styles.page}>
      {back}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <div className={styles.actions}>
            <h1>{ws.name}</h1>
            <Status workspace={ws} />
          </div>
          <p className={styles.muted}>
            {ws.slug} · {ws.id}
          </p>
        </div>
        <div className={styles.actions}>
          {!finance && !deleted && <SupportSessionForm workspace={ws} confirmRequired={!admin} />}
          {admin && !deleted && button('export')}
          {canBill && !suspended && button('change-plan')}
          {admin && suspended && button('unsuspend')}
          {admin && deleted && button('cancel-deletion')}
        </div>
      </div>
      {ws.purge_after && (
        <p className="text-sm font-semibold text-[var(--color-danger)]">
          {t('purgeAt')} {date(ws.purge_after)}
        </p>
      )}
      {archiveId && <ArchiveDownload key={archiveId} workspaceId={id} archiveId={archiveId} />}
      <nav className={styles.workspaceNav} aria-label={t('workspace')}>
        {tabs.map((name) => (
          <Button
            key={name}
            size="sm"
            variant="ghost"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {t(name)}
          </Button>
        ))}
      </nav>
      {tab === 'details' && (
        <div className={cards}>
          <section className={styles.panel}>
            <h2>{t('details')}</h2>
            <Rows
              rows={[
                [t('owner'), owner?.email ?? ws.owner_user_id],
                [t('created'), date(ws.created_at)],
                [t('lastLogin'), date(ws.last_login_at)],
                [t('members'), members.length],
              ]}
            />
            {ws.suspended_reason && (
              <p className={'mt-2 [overflow-wrap:anywhere] ' + styles.muted}>
                {ws.suspended_reason}
              </p>
            )}
          </section>
          <section className={styles.panel}>
            <h2>{t('quotas')}</h2>
            <Rows
              rows={[
                [t('plan'), usage.plan_name],
                ...usage.meters.map((meter): [string, string] => [
                  labels.feature(meter.feature),
                  fmt.number(meter.used) +
                    ' / ' +
                    (meter.unlimited ? t('noLimit') : fmt.number(meter.granted)),
                ]),
              ]}
            />
          </section>
        </div>
      )}
      {tab === 'members' && (
        <section className={styles.panel} style={{ padding: 0 }}>
          <div className={styles.tableScroll} role="region" tabIndex={0} aria-label={t('members')}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('member')}</th>
                  <th>Email</th>
                  <th>{t('role')}</th>
                  <th>{t('status')}</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.user_id}>
                    <td>{m.name ?? m.user_id}</td>
                    <td>{m.email ?? '—'}</td>
                    <td>{m.role}</td>
                    <td>{m.status === 'active' ? t('active') : t('inactive')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === 'subscription' && (
        <div className={cards}>
          <section className={styles.panel}>
            <h2>{usage.plan_name}</h2>
            <Rows
              rows={[
                [t('status'), t(usage.subscription_status)],
                [t('interval'), subscription ? t(subscription.interval) : '—'],
                [t('trialEnd'), date(subscription?.trial_ends_at)],
                [
                  t('currentPeriod'),
                  [date(usage.current_period_start), date(usage.current_period_end)].join(' – '),
                ],
              ]}
            />
            {admin &&
              !deleted &&
              usage.subscription_status === 'trialing' &&
              button('extend-trial')}
          </section>
          {role !== 'support' && (
            <section className={styles.panel}>
              <h2>{t('invoice')}</h2>
              <Rows
                rows={data.invoices.map((row) => [
                  row.number,
                  <span key={row.id}>
                    {fmt.number(row.total)} ₫ · {row.status}
                  </span>,
                ])}
              />
            </section>
          )}
        </div>
      )}
      {tab === 'quotas' && (
        <>
          {canBill && (
            <div className={styles.actions}>
              {button('grants')}
              {button('overrides')}
            </div>
          )}
          <Quotas data={data} />
          <section className={styles.panel}>
            <h2>{t('activeOverrides')}</h2>
            <Rows
              rows={Object.entries(subscription?.overrides ?? {}).map(([key, value]) => [
                labels.feature(key),
                Array.isArray(value) ? value.map(labels.option).join(', ') : String(value),
              ])}
            />
            {subscription?.override_expires_at && (
              <p className={styles.muted}>
                {t('expires', { time: date(subscription.override_expires_at) })}
              </p>
            )}
          </section>
        </>
      )}
      {tab === 'resources' && !finance && (
        <div className={cards}>
          {[t('channels'), t('teams')].map((title, index) => (
            <section className={styles.panel} key={title}>
              <h2>{title}</h2>
              <Rows
                rows={(index === 0 ? channels : teams).map((row) => [
                  row.name,
                  <Badge key={row.name} tone={row.is_active ? 'success' : 'neutral'}>
                    {t(row.is_active ? 'active' : 'inactive')}
                  </Badge>,
                ])}
              />
            </section>
          ))}
        </div>
      )}
      {tab === 'audit' && (
        <div className={cards}>
          {!finance && (
            <section className={styles.panel}>
              <h2>{t('workspaceLog')}</h2>
              <Rows rows={data.tenant_audit.map((row) => [row.action, date(row.created_at)])} />
            </section>
          )}
          <section className={styles.panel}>
            <h2>{t('platformLog')}</h2>
            <Rows rows={data.platform_audit.map((row) => [row.action, date(row.created_at)])} />
          </section>
        </div>
      )}
      {tab === 'danger' && admin && (
        <section className={styles.panel}>
          <h2 className="mb-4">{t('danger')}</h2>
          <div className={styles.actions}>
            {deleted ? (
              button('cancel-deletion')
            ) : (
              <>
                {suspended ? button('unsuspend') : button('suspend')}
                {button('change-owner')}
                {button('schedule-deletion', true)}
              </>
            )}
          </div>
          {!deleted && members.filter((m) => m.status === 'active').length < 2 && (
            <p className={'mt-3 ' + styles.muted}>{t('noMember')}</p>
          )}
        </section>
      )}
      {action && (
        <WorkspaceAction
          action={action}
          data={data}
          onClose={() => setAction(null)}
          onArchive={setArchiveId}
        />
      )}
    </div>
  );
}

'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChartNoAxesCombined,
  Download,
  ReceiptText,
  UserPlus,
} from 'lucide-react';
import type { PlatformSummary } from '@kconnect/shared';
import { Badge, Button, useToastContext } from '@/components/ui';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { exportCsv } from './admin.api';
import { usePlatformSummary } from './AdminShell';
import styles from './admin.module.css';

function Breakdown({
  title,
  values,
  total,
  plans = false,
}: {
  title: string;
  values: Record<string, number>;
  total: number;
  plans?: boolean;
}) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const rows = Object.entries(values).sort((a, b) => b[1] - a[1]);
  return (
    <section className={styles.panel}>
      <h2>{title}</h2>
      {rows.length === 0 && <p className={styles.muted}>{t('empty')}</p>}
      <dl className="mt-2 space-y-2">
        {rows.map(([key, n]) => (
          <div key={key}>
            <div className={styles.line}>
              <dt className={plans ? 'capitalize' : ''}>
                {plans ? key.replaceAll('_', ' ') : t(key)}
              </dt>
              <dd>
                {fmt.number(n)}{' '}
                <span className={styles.muted}>
                  ·{' '}
                  {fmt.number(total ? n / total : 0, {
                    style: 'percent',
                    maximumFractionDigits: 1,
                  })}
                </span>
              </dd>
            </div>
            <div className={styles.bar} aria-hidden="true">
              <span style={{ width: (total ? (n * 100) / total : 0) + '%' }} />
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}

type UsageRow = PlatformSummary['top_usage'][number];
const columns = ['workspace', 'meter', 'used', 'limit', 'ratio'] as const;
type SortField = (typeof columns)[number];
const ratio = (row: UsageRow) => (row.granted ? row.used / row.granted : 0);
function UsageTable({ rows }: { rows: UsageRow[] }) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const labels = useCatalogLabels();
  const [sort, setSort] = useState<{ field: SortField; ascending: boolean }>({
    field: 'used',
    ascending: false,
  });
  const meter = (row: UsageRow) => labels.feature(row.bucket_key + '_per_month', row.bucket_key);
  const compare = (a: UsageRow, b: UsageRow) => {
    switch (sort.field) {
      case 'workspace':
        return a.slug.localeCompare(b.slug);
      case 'meter':
        return meter(a).localeCompare(meter(b));
      case 'used':
        return a.used - b.used;
      case 'limit':
        return a.granted - b.granted;
      case 'ratio':
        return ratio(a) - ratio(b);
    }
  };
  const sorted = [...rows].sort((a, b) => compare(a, b) * (sort.ascending ? 1 : -1));
  return (
    <section className={styles.panel} style={{ padding: 0 }}>
      <h2 className="px-5 py-4" id="usage-heading">
        {t('usage')}
      </h2>
      {rows.length === 0 ? (
        <p className={'px-5 pb-5 ' + styles.muted}>{t('empty')}</p>
      ) : (
        <div
          className={styles.tableScroll}
          role="region"
          aria-labelledby="usage-heading"
          tabIndex={0}
        >
          <table className={styles.table} aria-labelledby="usage-heading">
            <thead>
              <tr>
                {columns.map((field, i) => {
                  const active = field === sort.field;
                  const Icon = active ? (sort.ascending ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return (
                    <th
                      key={field}
                      scope="col"
                      className={i > 1 ? 'text-right' : ''}
                      aria-sort={active ? (sort.ascending ? 'ascending' : 'descending') : undefined}
                    >
                      <button
                        onClick={() =>
                          setSort({ field, ascending: active ? !sort.ascending : true })
                        }
                      >
                        {t(field)}
                        <Icon aria-hidden="true" size={14} />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => (
                <tr key={row.workspace_id + row.bucket_key}>
                  <th scope="row">{row.slug}</th>
                  <td>{meter(row)}</td>
                  <td className="text-right">{fmt.number(row.used)}</td>
                  <td className="text-right">{fmt.number(row.granted)}</td>
                  <td className="text-right">
                    <Badge
                      tone={ratio(row) >= 1 ? 'danger' : ratio(row) >= 0.8 ? 'warning' : 'neutral'}
                    >
                      {fmt.number(ratio(row), { style: 'percent', maximumFractionDigits: 1 })}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function PlatformDashboard() {
  const data = usePlatformSummary();
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const { pushToast } = useToastContext();
  const download = useMutation({
    mutationFn: () => exportCsv('/admin/dashboard/summary/export', 'kconnect-platform.csv'),
    onError: () => pushToast({ tone: 'danger', title: t('exportFailed') }),
  });
  const money = (value: number) =>
    fmt.number(value, { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
  const percent = (value: number) =>
    fmt.number(value, { style: 'percent', maximumFractionDigits: 2 });
  const stats = [
    {
      title: t('workspaces'),
      icon: Building2,
      value: fmt.number(data.total_workspaces),
      detail: t('churn') + ' · ' + fmt.number(data.churn_month),
    },
    { title: 'MRR', icon: ReceiptText, value: money(data.mrr), detail: t('mrr') },
    { title: 'ARR', icon: ChartNoAxesCombined, value: money(data.arr), detail: t('arr') },
    {
      title: t('conversion'),
      icon: UserPlus,
      value: percent(data.conversion_rate),
      detail: t('converted', {
        paid: fmt.number(data.converted),
        free: fmt.number(data.free_signups),
      }),
    },
  ];
  return (
    <div className={styles.page}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>{t('overview')}</h1>
          <p className={styles.muted}>
            {t('updated', {
              time: fmt.dateTime(new Date(data.generated_at), {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: 'short',
              }),
            })}
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Download size={15} />}
          isLoading={download.isPending}
          onClick={() => download.mutate()}
        >
          {t('download')}
        </Button>
      </div>
      <dl className={styles.metrics}>
        {stats.map(({ title, icon: Icon, value, detail }) => (
          <div key={title}>
            <dt>
              <Icon aria-hidden="true" />
              {title}
            </dt>
            <dd className={styles.value}>{value}</dd>
            <dd className={styles.muted}>{detail}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.columns}>
        <Breakdown title={t('byPlan')} values={data.by_plan} total={data.total_workspaces} plans />
        <Breakdown title={t('byStatus')} values={data.by_status} total={data.total_workspaces} />
        <section className={styles.panel}>
          <h2>{t('signups')}</h2>
          <dl className="mt-2">
            {[
              ['last7', data.signups_7d],
              ['last30', data.signups_30d],
            ].map(([label, n]) => (
              <div key={label} className={styles.line}>
                <dt>{t(String(label))}</dt>
                <dd>{fmt.number(Number(n))}</dd>
              </div>
            ))}
          </dl>
          <h2 className="mt-4">{t('billing')}</h2>
          <dl className="mt-2">
            {(['overdue', 'unmatched'] as const).map((key) => (
              <div className={styles.line} key={key}>
                <dt>
                  {t(key)} ({fmt.number(data[key].count)})
                </dt>
                <dd>{money(data[key].amount)}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-[18px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <UsageTable rows={data.top_usage} />
        <section className={styles.panel}>
          <h2>{t('health')}</h2>
          <dl className="mt-2">
            {Object.entries({
              exhausted: fmt.number(data.quota_exhaustions),
              running: fmt.number(data.jobs.running),
              pending: fmt.number(data.jobs.pending),
              failedJobs: fmt.number(data.jobs.failed),
              api: percent(data.api_error_rate),
            }).map(([key, value]) => (
              <div key={key} className={styles.line}>
                <dt>{t(key)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import type { EntitlementValue } from '@kconnect/shared';
import { Badge, Button, Skeleton } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { usePlatformSummary } from './AdminShell';
import { changes, loadCatalog, type CatalogPlan, type Editor } from './catalog.api';
import { CatalogEditor } from './CatalogEditor';
import { PlanMigration } from './PlanMigration';
import styles from './admin.module.css';

function useValue() {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  const fmt = useFormatter();
  return (value?: EntitlementValue) => {
    if (value === undefined) return t('missingValue');
    if (typeof value === 'boolean') return t(value ? 'enabled' : 'disabled');
    if (typeof value === 'number') return value < 0 ? t('noLimit') : fmt.number(value);
    if (Array.isArray(value)) return value.map(labels.option).join(', ') || '—';
    return labels.option(value);
  };
}

function PriceHistory({ plan }: { plan: CatalogPlan }) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">{t('prices')}</summary>
      {plan.prices?.map((price) => (
        <div className={styles.line} key={price.id}>
          <span>
            {fmt.dateTime(new Date(price.created_at), {
              dateStyle: 'medium',
              timeZone: 'Asia/Ho_Chi_Minh',
            })}{' '}
            · {t(price.interval)}
          </span>
          <span className={price.is_active ? 'font-semibold' : 'line-through'}>
            {fmt.number(price.amount)} ₫
          </span>
        </div>
      ))}
    </details>
  );
}

function PlanHistory({ plan }: { plan: CatalogPlan }) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const labels = useCatalogLabels();
  const value = useValue();
  const versions = plan.version_history.filter((entry) => entry.version !== plan.version);
  const [selected, setSelected] = useState(versions.at(-1)?.version);
  const previous = versions.find((entry) => entry.version === selected);
  const keys = previous ? changes(previous.entitlements, plan.entitlements) : [];
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">{t('history')}</summary>
      {previous ? (
        <div className="mt-3 space-y-3">
          <label className={styles.field}>
            {t('previousVersion')}
            <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
              {versions.map((entry) => (
                <option key={entry.version} value={entry.version}>
                  v{entry.version} ·{' '}
                  {fmt.dateTime(new Date(entry.saved_at), {
                    dateStyle: 'medium',
                    timeZone: 'Asia/Ho_Chi_Minh',
                  })}
                </option>
              ))}
            </select>
          </label>
          {keys.length ? (
            keys.map((key) => (
              <div key={key} className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
                <strong>{labels.feature(key)}</strong>
                <span>
                  {value(previous.entitlements[key])} → {value(plan.entitlements[key])}
                </span>
              </div>
            ))
          ) : (
            <p className={styles.muted}>{t('noChange')}</p>
          )}
        </div>
      ) : (
        <p className={'mt-3 ' + styles.muted}>{t('noHistory')}</p>
      )}
    </details>
  );
}

export function Catalog() {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const labels = useCatalogLabels();
  const value = useValue();
  const userId = useAuthStore((s) => s.user?.id);
  const { platform_role } = usePlatformSummary();
  const canEdit = platform_role === 'super_admin';
  const { data, isError, refetch } = useQuery({
    queryKey: ['admin', userId, 'catalog'],
    queryFn: loadCatalog,
    gcTime: 0,
    retry: false,
  });
  const [tab, setTab] = useState('catalog');
  const [filter, setFilter] = useState('');
  const [edit, setEdit] = useState<Editor | null>(null);
  if (isError)
    return (
      <div className={styles.page} role="alert">
        {t('failed')}
        <Button onClick={() => void refetch()}>{t('retry')}</Button>
      </div>
    );
  if (!data) return <Skeleton className="mt-6 h-48" />;
  const { plans, features, packs } = data;
  const close = () => setEdit(null);
  const action = (editor: Editor) =>
    canEdit && (
      <Button key={editor.op} size="sm" variant="secondary" onClick={() => setEdit(editor)}>
        {t(editor.op)}
      </Button>
    );
  const create =
    tab === 'catalog'
      ? 'newPlan'
      : tab === 'features'
        ? 'newFeature'
        : tab === 'packs'
          ? 'newPack'
          : null;
  const visible = features.filter((f) =>
    (f.key + ' ' + labels.feature(f.key)).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const activePlans = plans.filter((p) => p.status !== 'archived' && p.code !== 'restricted');
  return (
    <div className={styles.page}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>{t('catalog')}</h1>
        {canEdit && create && (
          <Button size="sm" onClick={() => setEdit({ op: create })}>
            {t(create)}
          </Button>
        )}
      </div>
      <nav className={styles.workspaceNav} aria-label={t('catalog')}>
        {['catalog', 'comparison', 'features', 'packs'].map((key) => (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={tab === key}
            key={key}
            onClick={() => {
              setTab(key);
              setFilter('');
            }}
          >
            {t(key)}
          </Button>
        ))}
      </nav>
      {tab === 'catalog' && (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <section key={plan.id} className={styles.panel}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="[overflow-wrap:anywhere]">{plan.name}</h2>
                  <p className={styles.muted + ' [overflow-wrap:anywhere]'}>
                    {plan.code} · v{plan.version} · {t(plan.visibility)}
                  </p>
                </div>
                <Badge
                  tone={
                    plan.status === 'active'
                      ? 'success'
                      : plan.status === 'draft'
                        ? 'info'
                        : 'neutral'
                  }
                >
                  {t(plan.status)}
                </Badge>
              </div>
              <p className={'my-3 [overflow-wrap:anywhere] ' + styles.muted}>
                {labels.copy(plan.description)}
              </p>
              {plan.prices
                ?.filter((price) => price.is_active)
                .map((price) => (
                  <div className={styles.line} key={price.id}>
                    <span>{t(price.interval)}</span>
                    <strong>{fmt.number(price.amount)} ₫</strong>
                  </div>
                ))}
              {plan.prices?.length ? <PriceHistory plan={plan} /> : null}
              <PlanHistory key={plan.version} plan={plan} />
              {canEdit && (
                <div className={'mt-5 ' + styles.actions}>
                  {action({ op: 'editPlan', plan })}
                  {plan.status !== 'active' && action({ op: 'publish', plan })}
                  {!plan.is_default_plan &&
                    plan.code !== 'restricted' &&
                    plan.status !== 'archived' &&
                    action({ op: 'newPrice', plan })}
                  {plan.status === 'active' && plan.version > 1 && action({ op: 'migrate', plan })}
                  {!plan.is_default_plan &&
                    plan.code !== 'restricted' &&
                    plan.status === 'active' &&
                    action({ op: 'archivePlan', plan })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      {(tab === 'comparison' || tab === 'features') && (
        <>
          <input
            type="search"
            aria-label={t('searchFeature')}
            placeholder={t('searchFeature')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-10 w-full max-w-md rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 text-sm"
          />
          <div className={styles.panel} style={{ padding: 0 }}>
            <div className={styles.tableScroll} tabIndex={0} aria-label={t(tab)} role="region">
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('feature')}</th>
                    {tab === 'comparison' ? (
                      activePlans.map((plan) => (
                        <th key={plan.id} scope="col">
                          {plan.name} · v{plan.version}
                        </th>
                      ))
                    ) : (
                      <>
                        <th>{t('type')}</th>
                        <th>{t('defaultValue')}</th>
                        <th>{t('visibility')}</th>
                        {canEdit && <th>{t('actions')}</th>}
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((feature) => (
                    <tr key={feature.id}>
                      <td>
                        <strong className="font-medium">{labels.feature(feature.key)}</strong>
                        <div className={styles.muted}>{feature.key}</div>
                      </td>
                      {tab === 'comparison' ? (
                        activePlans.map((plan) => (
                          <td key={plan.id} className="max-w-60 !whitespace-normal">
                            {value(plan.entitlements[feature.key])}
                          </td>
                        ))
                      ) : (
                        <>
                          <td>{t(feature.type === 'meter' ? 'meterType' : feature.type)}</td>
                          <td>{value(feature.default_value)}</td>
                          <td>{t(feature.is_public ? 'public' : 'private')}</td>
                          {canEdit && <td>{action({ op: 'editFeature', feature })}</td>}
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visible.length && <p className="p-5 text-sm">{t('noMatch')}</p>}
            </div>
          </div>
        </>
      )}
      {tab === 'packs' && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {packs.map((pack) => (
            <section className={styles.panel + ' [overflow-wrap:anywhere]'} key={pack.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2>{pack.name}</h2>
                <Badge tone={pack.is_active ? 'success' : 'neutral'}>
                  {t(pack.is_active ? 'active' : 'inactive')}
                </Badge>
              </div>
              <p className={'my-3 ' + styles.muted}>
                {pack.code} · {labels.copy(pack.description)}
              </p>
              <div className={styles.line}>
                <span>{labels.feature(pack.bucket_key)}</span>
                <strong>{fmt.number(pack.quantity)}</strong>
              </div>
              <div className={styles.line}>
                <span>{t('validity')}</span>
                <strong>{pack.validity_days}</strong>
              </div>
              <div className={styles.line}>
                <strong>{fmt.number(pack.price_amount)} ₫</strong>
                {action({ op: 'editPack', pack })}
              </div>
            </section>
          ))}
        </div>
      )}
      {edit?.op === 'migrate' ? (
        <PlanMigration plan={edit.plan} close={close} />
      ) : (
        edit && <CatalogEditor editor={edit} data={data} close={close} />
      )}
    </div>
  );
}

'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, Input } from '@/components/ui';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { ApiClientError } from '@/lib/http/api.client';
import { changeCatalog, issuesFor, type MigrationResult, type CatalogPlan } from './catalog.api';
import styles from './admin.module.css';

export function PlanMigration({ plan, close }: { plan: CatalogPlan; close: () => void }) {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  const cache = useQueryClient();
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<MigrationResult | null>(null);
  const [migrated, setMigrated] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const applyKey = useRef('');
  async function run() {
    setBusy(true);
    setErrors([]);
    try {
      const result = await changeCatalog<MigrationResult>(
        'plans/' + plan.id + '/migrate-subscribers',
        'POST',
        { reason: reason.trim(), dry_run: !preview, preview_hash: preview?.preview_hash },
        preview ? applyKey.current : crypto.randomUUID(),
      );
      if (!preview) {
        applyKey.current = crypto.randomUUID();
        setPreview(result);
      } else {
        await cache.invalidateQueries({ queryKey: ['admin'] });
        setMigrated(result.migrated_count);
      }
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 409) {
        setPreview(null);
        setErrors([t('stalePreview')]);
      } else setErrors(issuesFor(error, t('changeFailed')));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={t('migrate')}
      description={t('migrationPlan', {
        plan: plan.name,
        version: preview?.target_version ?? plan.version,
      })}
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      className="max-h-[90dvh] max-w-2xl! overflow-y-auto"
    >
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Input
          name="reason"
          label={t('reason')}
          minLength={10}
          maxLength={500}
          required
          value={reason}
          disabled={busy || migrated !== null}
          onChange={(e) => {
            setPreview(null);
            setReason(e.target.value);
          }}
        />
        {preview && (
          <>
            <strong>
              {t('affected')} · {preview.affected_count}
            </strong>
            {preview.workspaces.length ? (
              <div className={styles.tableScroll}>
                <table className={styles.table + ' max-sm:block max-sm:w-full max-sm:min-w-0!'}>
                  <thead className="max-sm:sr-only">
                    <tr>
                      <th>{t('workspace')}</th>
                      <th>{t('version')}</th>
                      <th>{t('exceeded')}</th>
                    </tr>
                  </thead>
                  <tbody className="max-sm:grid max-sm:gap-4">
                    {preview.workspaces.map((row) => (
                      <tr
                        key={row.workspace_id}
                        className="max-sm:grid max-sm:grid-cols-1 max-sm:rounded-md max-sm:border max-sm:border-[var(--color-border)] max-sm:p-2 max-sm:[&>td]:border-0! max-sm:[&>td]:p-1! max-sm:[&>td]:whitespace-normal! max-sm:[overflow-wrap:anywhere]"
                      >
                        <td>
                          <Link
                            className={styles.dataLink}
                            href={'/admin/workspaces/' + row.workspace_id}
                          >
                            {row.workspace_id}
                          </Link>
                        </td>
                        <td>
                          v{row.current_plan_version} → v{row.target_plan_version}
                        </td>
                        <td>
                          {row.exceeded_gauges.length
                            ? row.exceeded_gauges.map((gauge) => (
                                <div key={gauge.feature} className="text-[var(--color-danger)]">
                                  <span className="sm:hidden">{t('exceeded')} · </span>
                                  {labels.feature(gauge.feature)} · {gauge.current} /{' '}
                                  {gauge.new_limit}
                                </div>
                              ))
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>{t('emptyMigration')}</p>
            )}
          </>
        )}
        {errors.length > 0 && <p role="alert">{errors.join(' · ')}</p>}
        {migrated !== null ? (
          <p role="status">{t('migrationResult', { count: migrated })}</p>
        ) : (
          <Button
            isLoading={busy}
            disabled={reason.trim().length < 10 || preview?.affected_count === 0}
            onClick={() => void run()}
          >
            {preview
              ? t('applyMigration', { count: preview.affected_count })
              : t('previewMigration')}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

'use client';

import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import { Button, Input, ErrorBanner } from '@/components/ui';
import { findLocations } from '@/features/admin/admin.api';
import { usePlatformSummary } from '@/features/admin/AdminShell';
import styles from '@/features/admin/admin.module.css';

export default function PlatformSearch() {
  const t = useTranslations('admin');
  const { platform_role } = usePlatformSummary();
  const lookup = useMutation({ mutationFn: findLocations });
  return (
    <div className={styles.page}>
      <h1>{t('location')}</h1>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get('q') ?? '').trim();
          if (q.length >= 2) lookup.mutate(q);
        }}
      >
        <div className="min-w-0 flex-1 basis-72">
          <Input
            label={t(platform_role === 'finance' ? 'financeQuery' : 'query')}
            name="q"
            minLength={2}
            maxLength={254}
            required
            autoComplete="off"
            onChange={() => lookup.reset()}
          />
        </div>
        <Button type="submit" isLoading={lookup.isPending} leftIcon={<Search size={16} />}>
          {t('search')}
        </Button>
      </form>
      {lookup.isError && <ErrorBanner message={t('failed')} />}
      {lookup.data?.length === 0 && <p role="status">{t('noMatch')}</p>}
      {lookup.data?.length ? (
        <div className={styles.tableScroll} role="region" aria-label={t('location')} tabIndex={0}>
          <table className={styles.table} aria-label={t('location')}>
            <thead>
              <tr>
                {['resource', 'workspaceId', 'resourceId', 'status'].map((key) => (
                  <th scope="col" key={key}>
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lookup.data.map((row) => (
                <tr key={row.resource + row.resource_id}>
                  <th scope="row">{t(row.resource)}</th>
                  <td className="font-mono">
                    <Link
                      className="text-[var(--color-accent-ink)] underline"
                      href={'/admin/workspaces/' + row.workspace_id}
                    >
                      {row.workspace_id}
                    </Link>
                  </td>
                  <td className="font-mono">{row.resource_id}</td>
                  <td>{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

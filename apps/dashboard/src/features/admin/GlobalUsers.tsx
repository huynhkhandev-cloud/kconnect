'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  USER_STATUSES,
  PLATFORM_ROLES,
  type UserStatus,
  type PlatformRole,
} from '@kconnect/shared';
import { Button, Input, Skeleton } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/lib/http/api.client';
import { usePlatformSummary } from './AdminShell';
import { AdminActionDialog } from './AdminActionDialog';
import { WorkspaceLink, useFinanceFormat } from './FinanceTable';
import styles from './admin.module.css';

interface Account {
  id: string;
  email: string;
  full_name: string;
  platform_role: PlatformRole | null;
  status: UserStatus;
  two_factor_enabled: boolean;
  last_login_at: string | null;
  memberships: { workspace_id: string; status: string; role: string }[];
  invitations: { workspace_id: string; expires_at: string; role: string }[];
}
type UserAction =
  'disable' | 'enable' | 'force-logout' | 'reset-password' | 'reset-2fa' | 'platform-role';
type Selection = { user: Account; action: UserAction };
function ChangeAccount({ selection, close }: { selection: Selection; close: () => void }) {
  const t = useTranslations('admin');
  const { action, user } = selection;
  const [nextRole, setRole] = useState<string>(user.platform_role ?? '');
  const roleChange = action === 'platform-role';
  return (
    <AdminActionDialog
      title={t(action)}
      description={user.full_name + ' · ' + user.email}
      close={close}
      path={'users/' + user.id + '/' + action}
      elevated={action === 'reset-2fa' || roleChange}
      disabled={roleChange && nextRole === (user.platform_role ?? '')}
      fields={() => (roleChange ? { platform_role: nextRole || null } : {})}
    >
      <p>{t(action + 'Hint')}</p>
      {roleChange && (
        <label className={styles.field}>
          {t('role')}
          <select value={nextRole} onChange={(e) => setRole(e.target.value)}>
            <option value="">{t('noPlatformRole')}</option>
            {PLATFORM_ROLES.map((role) => (
              <option
                key={role}
                value={role}
                disabled={!user.two_factor_enabled || user.status !== 'active'}
              >
                {t(role)}
              </option>
            ))}
          </select>
        </label>
      )}
    </AdminActionDialog>
  );
}

export function GlobalUsers() {
  const t = useTranslations('admin');
  const { date } = useFinanceFormat();
  const superAdmin = usePlatformSummary().platform_role === 'super_admin';
  const userId = useAuthStore((s) => s.user?.id);
  const [filters, setFilters] = useState('');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<Selection | null>(null);
  const limit = 20;
  const query = useQuery({
    queryKey: ['admin', userId, 'users', filters, page],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      apiClient.request<{ items: Account[]; total: number }>(
        '/admin/users?page=' + page + '&limit=' + limit + filters,
        { signal },
      ),
  });
  const data = query.data;
  function actions(user: Account) {
    if (user.id === userId || user.status === 'invited' || (user.platform_role && !superAdmin))
      return '—';
    const active = user.status === 'active';
    const choices: UserAction[] = active
      ? ['force-logout', 'reset-password', 'disable']
      : ['enable'];
    if (superAdmin) {
      if (user.two_factor_enabled) choices.push('reset-2fa');
      if ((active && user.two_factor_enabled) || user.platform_role) choices.push('platform-role');
    }
    return (
      <div className={styles.actions + ' max-w-80'}>
        {choices.map((action) => (
          <Button
            key={action}
            variant="secondary"
            size="sm"
            onClick={() => setSelection({ user, action })}
          >
            {t(action)}
          </Button>
        ))}
      </div>
    );
  }
  return (
    <>
      <form
        className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_200px_auto]"
        onReset={() => {
          setPage(1);
          setFilters('');
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const params = new URLSearchParams();
          new FormData(event.currentTarget).forEach((value, key) => {
            if (typeof value === 'string' && value.trim()) params.set(key, value.trim());
          });
          setPage(1);
          setFilters('&' + params.toString());
        }}
      >
        <Input type="search" label={t('userSearch')} name="q" maxLength={254} />
        <label className={styles.field}>
          {t('status')}
          <select name="status">
            <option value="">{t('allStatuses')}</option>
            {USER_STATUSES.map((key) => (
              <option value={key} key={key}>
                {t(key)}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.actions}>
          <Button type="submit">{t('search')}</Button>
          <Button type="reset" variant="secondary">
            {t('reset')}
          </Button>
        </div>
      </form>
      {query.isError ? (
        <p role="alert">
          {t('failed')} <Button onClick={() => void query.refetch()}>{t('retry')}</Button>
        </p>
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <div className={styles.panel} style={{ padding: 0 }}>
            <div
              className={styles.tableScroll}
              tabIndex={0}
              role="region"
              aria-label={t('globalUsers')}
            >
              <table className={styles.table}>
                <thead>
                  <tr>
                    {['account', 'status', 'lastLogin', 'memberships', 'actions'].map((key) => (
                      <th key={key} scope="col">
                        {t(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.full_name}</strong>
                        <p>{user.email}</p>
                        <p className={styles.muted}>{user.id}</p>
                      </td>
                      <td>
                        {t(user.status)} · {t(user.platform_role ?? 'noPlatformRole')}
                        <p className={styles.muted}>
                          2FA · {t(user.two_factor_enabled ? 'enabled' : 'disabled')}
                        </p>
                      </td>
                      <td>{date(user.last_login_at)}</td>
                      <td>
                        <details>
                          <summary className="cursor-pointer">
                            {t('memberships')} · {user.memberships.length}
                          </summary>
                          {user.memberships.map((row) => (
                            <p key={row.workspace_id}>
                              <WorkspaceLink id={row.workspace_id} /> · {row.role} · {t(row.status)}
                            </p>
                          ))}
                        </details>
                        <details>
                          <summary className="cursor-pointer">
                            {t('invitations')} · {user.invitations.length}
                          </summary>
                          {user.invitations.map((row) => (
                            <p key={row.workspace_id}>
                              <WorkspaceLink id={row.workspace_id} /> · {row.role} ·{' '}
                              {t('expires', { time: date(row.expires_at) })}
                            </p>
                          ))}
                        </details>
                      </td>
                      <td>{actions(user)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.items.length && <p className="p-5">{t('noMatch')}</p>}
            </div>
          </div>
          {(page > 1 || data.total > limit) && (
            <div className={styles.actions}>
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t('previous')}
              </Button>
              <span>{t('pageNumber', { page })}</span>
              <Button
                size="sm"
                variant="secondary"
                disabled={page * limit >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {t('next')}
              </Button>
            </div>
          )}
        </>
      )}
      {selection && <ChangeAccount selection={selection} close={() => setSelection(null)} />}
    </>
  );
}

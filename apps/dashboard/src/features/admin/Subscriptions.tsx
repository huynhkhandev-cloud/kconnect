'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminActionDialog } from './AdminActionDialog';
import { loadPlans } from './workspaces.api';
import type { SubscriptionRow } from './finance.api';
import { FinanceTable, useFinanceFormat, WorkspaceLink } from './FinanceTable';
import styles from './admin.module.css';

type Reminder = 'pause' | 'resume' | 'resend';
export function Subscriptions() {
  const t = useTranslations('admin');
  const { date } = useFinanceFormat();
  const userId = useAuthStore((s) => s.user?.id);
  const [edit, setEdit] = useState<{ sub: SubscriptionRow; action: Reminder } | null>(null);
  const plans = useQuery({
    queryKey: ['admin', userId, 'plans'],
    queryFn: loadPlans,
    gcTime: 0,
    retry: false,
  });
  return (
    <>
      <FinanceTable<SubscriptionRow>
        path="subscriptions"
        plans={plans.data ?? []}
        headers={['plan', 'workspace', 'status', 'renewal', 'dunning', 'actions']}
        row={(sub) => {
          const plan = plans.data?.find((p) => p.id === sub.plan_id);
          const canRenew =
            plan &&
            !plan.is_default_plan &&
            sub.current_period_end &&
            !sub.cancel_at_period_end &&
            ['active', 'past_due'].includes(sub.status);
          const button = (action: Reminder) => (
            <Button size="sm" variant="secondary" onClick={() => setEdit({ sub, action })}>
              {t(action)}
            </Button>
          );
          return (
            <>
              <td>
                <strong>{plan?.name ?? sub.plan_id}</strong> · v{sub.plan_version}
                <div className={styles.muted}>{sub.interval ? t(sub.interval) : ''}</div>
              </td>
              <td>
                <WorkspaceLink id={sub.workspace_id} />
              </td>
              <td>{t(sub.status)}</td>
              <td>
                {sub.cancel_at_period_end ? t('ends') + ' · ' : ''}
                {date(sub.trial_ends_at ?? sub.current_period_end)}
              </td>
              <td>{sub.dunning_paused ? t('paused') : t('step', { step: sub.dunning_step })}</td>
              <td>
                <div className={styles.actions}>
                  {canRenew && (
                    <>
                      {button(sub.dunning_paused ? 'resume' : 'pause')}
                      {sub.dunning_step > 0 && !sub.dunning_paused && button('resend')}
                    </>
                  )}
                </div>
              </td>
            </>
          );
        }}
      />
      {plans.isError && (
        <p role="alert">
          {t('failed')} <Button onClick={() => void plans.refetch()}>{t('retry')}</Button>
        </p>
      )}
      {edit && (
        <AdminActionDialog
          title={t(edit.action)}
          description={edit.sub.workspace_id}
          path={'subscriptions/' + edit.sub.id + '/dunning'}
          close={() => setEdit(null)}
          fields={() => ({ workspace_id: edit.sub.workspace_id, action: edit.action })}
        >
          <p>{t(edit.action + 'Hint')}</p>
        </AdminActionDialog>
      )}
    </>
  );
}

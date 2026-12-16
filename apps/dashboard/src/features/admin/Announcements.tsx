'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { SUBSCRIPTION_STATUSES, type PlanDto } from '@kconnect/shared';
import { Button, Input, Skeleton } from '@/components/ui';
import { apiClient } from '@/lib/http/api.client';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminActionDialog } from './AdminActionDialog';
import { useFinanceFormat } from './FinanceTable';
import { loadPlans } from './workspaces.api';
import styles from './admin.module.css';

interface Notice {
  id: string;
  version: number;
  message: string;
  starts_at: string;
  ends_at: string;
  plan_codes: string[];
  statuses: string[];
}
type Edit =
  { op: 'newAnnouncement' } | { op: 'editAnnouncement' | 'deleteAnnouncement'; notice: Notice };

function localTime(value?: string) {
  return value ? new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 19) : '';
}

function dateTime(value: string) {
  return new Date(value + '+07:00').toISOString();
}

function EditNotice({ edit, plans, close }: { edit: Edit; plans: PlanDto[]; close: () => void }) {
  const t = useTranslations('admin');
  const notice = 'notice' in edit ? edit.notice : null;
  const remove = edit.op === 'deleteAnnouncement';
  const [start, setStart] = useState(localTime(notice?.starts_at));
  const [end, setEnd] = useState(localTime(notice?.ends_at));
  const invalid = !!start && !!end && Date.parse(start + '+07:00') >= Date.parse(end + '+07:00');
  const planCodes = [
    ...new Set([...plans.map((plan) => plan.code), ...(notice?.plan_codes ?? [])]),
  ];
  return (
    <AdminActionDialog
      elevated
      title={t(edit.op)}
      description={t('timezone')}
      path={notice ? 'announcements/' + notice.id : 'announcements'}
      method={remove ? 'DELETE' : notice ? 'PUT' : 'POST'}
      close={close}
      disabled={!remove && (!start || !end || invalid)}
      fields={(form) => {
        if (remove) return { version: notice!.version };
        return {
          ...(notice ? { version: notice.version } : {}),
          message: form.get('message'),
          starts_at: dateTime(start),
          ends_at: dateTime(end),
          plan_codes: form.getAll('plan_codes'),
          statuses: form.getAll('statuses'),
        };
      }}
    >
      {remove ? (
        <p className="whitespace-pre-wrap">{notice?.message}</p>
      ) : (
        <>
          <label className={styles.field}>
            {t('message')}
            <textarea
              name="message"
              rows={3}
              defaultValue={notice?.message}
              required
              maxLength={1000}
            />
          </label>
          <Input
            type="datetime-local"
            name="starts_at"
            step={1}
            required
            label={t('starts')}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          <Input
            type="datetime-local"
            name="ends_at"
            step={1}
            required
            label={t('ends')}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
          {invalid && (
            <p role="alert" className="text-[var(--color-danger)]">
              {t('scheduleError')}
            </p>
          )}
          <p className={styles.muted}>{t('targetHint')}</p>
          <fieldset className={styles.actions}>
            <legend className="mb-2 font-medium">{t('plan')}</legend>
            {planCodes.map((code) => (
              <label key={code}>
                <input
                  type="checkbox"
                  name="plan_codes"
                  value={code}
                  defaultChecked={notice?.plan_codes.includes(code)}
                />{' '}
                {plans.find((plan) => plan.code === code)?.name ?? code}
              </label>
            ))}
          </fieldset>
          <fieldset className={styles.actions}>
            <legend className="mb-2 font-medium">{t('status')}</legend>
            {SUBSCRIPTION_STATUSES.map((status) => (
              <label key={status}>
                <input
                  type="checkbox"
                  name="statuses"
                  value={status}
                  defaultChecked={notice?.statuses.includes(status)}
                />{' '}
                {t(status)}
              </label>
            ))}
          </fieldset>
        </>
      )}
    </AdminActionDialog>
  );
}

export function Announcements() {
  const t = useTranslations('admin');
  const { date } = useFinanceFormat();
  const userId = useAuthStore((s) => s.user?.id);
  const [edit, setEdit] = useState<Edit | null>(null);
  const list = useQuery({
    queryKey: ['admin', userId, 'announcements'],
    queryFn: ({ signal }) => apiClient.request<Notice[]>('/admin/announcements', { signal }),
    gcTime: 0,
    retry: false,
  });
  const plans = useQuery({
    queryKey: ['admin', userId, 'plans'],
    queryFn: loadPlans,
    gcTime: 0,
    retry: false,
  });
  if (list.isError || plans.isError)
    return (
      <p role="alert">
        {t('failed')}
        <Button
          onClick={() => {
            void list.refetch();
            void plans.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </p>
    );
  if (!list.data || !plans.data) return <Skeleton className="h-40" />;
  return (
    <>
      <div>
        <Button onClick={() => setEdit({ op: 'newAnnouncement' })}>{t('newAnnouncement')}</Button>
      </div>
      {!list.data.length && <p className={styles.muted}>{t('empty')}</p>}
      {list.data.map((notice) => (
        <section
          key={notice.id}
          className={styles.panel + ' space-y-3 text-sm [overflow-wrap:anywhere]'}
        >
          <p className="whitespace-pre-wrap">{notice.message}</p>
          <p className={styles.muted}>
            {date(notice.starts_at)} → {date(notice.ends_at)} · {t('timezone')}
          </p>
          <p>
            {t('audience')} · {notice.plan_codes.join(', ') || t('allPlans')} ·{' '}
            {notice.statuses.map((status) => t(status)).join(', ') || t('allStatuses')}
          </p>
          <div className={styles.actions}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEdit({ op: 'editAnnouncement', notice })}
            >
              {t('editAnnouncement')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setEdit({ op: 'deleteAnnouncement', notice })}
            >
              {t('deleteAnnouncement')}
            </Button>
          </div>
        </section>
      ))}
      {edit && <EditNotice edit={edit} plans={plans.data} close={() => setEdit(null)} />}
    </>
  );
}

'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import type { EntitlementValue, FeatureDto } from '@kconnect/shared';
import { Button, Dialog, Input, useToastContext } from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { apiClient, ApiClientError } from '@/lib/http/api.client';
import { EntitlementInput } from './EntitlementInput';
import { scope, loadFeatures, loadPlans, type WorkspaceData } from './workspaces.api';
import styles from './admin.module.css';

export type Action =
  | 'suspend'
  | 'unsuspend'
  | 'schedule-deletion'
  | 'cancel-deletion'
  | 'change-owner'
  | 'extend-trial'
  | 'change-plan'
  | 'grants'
  | 'overrides'
  | 'export';
type Overrides = Record<string, EntitlementValue>;

function OverrideFields({
  data,
  values,
  features,
  onChange,
}: {
  data: WorkspaceData;
  values: Overrides;
  features: FeatureDto[];
  onChange: (values: Overrides) => void;
}) {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  const available = features.filter((f) => !Object.hasOwn(values, f.key));
  return (
    <div className="grid gap-3">
      {Object.entries(values).map(([key, value]) => {
        const feature = features.find((f) => f.key === key);
        const remove = () => {
          const next = { ...values };
          delete next[key];
          onChange(next);
        };
        return (
          <div key={key} className="grid gap-1 rounded-md border border-[var(--color-border)] p-3">
            {feature ? (
              <EntitlementInput
                feature={feature}
                value={value}
                onChange={(next) => onChange({ ...values, [key]: next })}
              />
            ) : (
              <span>{key}</span>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={remove}>
              {t('clearValue')}
            </Button>
          </div>
        );
      })}
      <label className={styles.field}>
        {t('feature')}
        <select
          value=""
          onChange={(e) => {
            const f = available.find((row) => row.key === e.target.value);
            if (f)
              onChange({ ...values, [f.key]: data.usage.entitlements[f.key] ?? f.default_value });
          }}
        >
          <option value="">+</option>
          {available.map((f) => (
            <option key={f.key} value={f.key}>
              {labels.feature(f.key)}
            </option>
          ))}
        </select>
      </label>
      {Object.keys(values).length > 0 && (
        <Button variant="ghost" type="button" onClick={() => onChange({})}>
          {t('clearAll')}
        </Button>
      )}
    </div>
  );
}

function localExpiry(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function WorkspaceAction({
  action,
  data,
  onClose,
  onArchive,
}: {
  action: Action;
  data: WorkspaceData;
  onClose: () => void;
  onArchive: (id: string) => void;
}) {
  const t = useTranslations('admin');
  const fmt = useFormatter();
  const { pushToast } = useToastContext();
  const client = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id);
  const labels = useCatalogLabels();
  const { workspace: ws, usage, subscription } = data;
  const [reason, setReason] = useState('');
  const [slug, setSlug] = useState('');
  const [target, setTarget] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [invoice, setInvoice] = useState(true);
  const [interval, setInterval] = useState('month');
  const [amount, setAmount] = useState(1);
  const [bucket, setBucket] = useState('');
  const [values, setValues] = useState<Overrides>(subscription?.overrides ?? {});
  const [expiry, setExpiry] = useState(
    action === 'overrides' ? localExpiry(subscription?.override_expires_at) : '',
  );
  const [opened] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submission = useRef<{ key: string; fingerprint: string } | null>(null);
  const plans = useQuery({
    queryKey: ['admin', userId, 'plans'],
    queryFn: loadPlans,
    enabled: action === 'change-plan',
  });
  const options =
    plans.data?.filter((plan) => plan.status === 'active' && plan.code !== 'restricted') ?? [];
  const plan = options.find((p) => p.code === planCode);
  const price = plan?.prices?.find((p) => p.is_active && p.interval === interval);
  const bill = Boolean(invoice && plan && !plan.is_default_plan);
  const features = useQuery({
    queryKey: ['admin', userId, 'features'],
    queryFn: loadFeatures,
    enabled: action === 'overrides' || action === 'grants',
  });
  const meters =
    features.data?.filter((feature) => feature.type === 'meter' && feature.bucket_key) ?? [];
  const members = data.members.filter(
    (row) => row.user_id !== ws.owner_user_id && row.status === 'active',
  );
  const elevated = action === 'change-owner' || action === 'schedule-deletion';
  const destructive = elevated || action === 'suspend';
  const expiring =
    action === 'grants' || (action === 'overrides' && Object.keys(values).length > 0);
  const expiryDate = expiring && expiry ? new Date(expiry) : null;
  const invalid =
    reason.trim().length < 10 ||
    (destructive && slug !== ws.slug) ||
    (action === 'change-owner' && !target) ||
    (action === 'change-plan' && (!plan || (!plan.is_default_plan && !price))) ||
    (action === 'grants' && (!bucket || !expiry)) ||
    (action === 'overrides' && !features.data) ||
    (expiryDate && !(expiryDate.getTime() > opened));
  const owner = data.members.find((row) => row.user_id === ws.owner_user_id);
  const recipient = members.find((row) => row.user_id === target);
  const preview = {
    suspend: t('suspendHint', { count: data.channels.filter((row) => row.is_active).length }),
    unsuspend: t('restoreHint'),
    'schedule-deletion': t('deleteHint', {
      date: fmt.dateTime(new Date(opened + 30 * 86400000), {
        dateStyle: 'long',
        timeZone: 'Asia/Ho_Chi_Minh',
      }),
    }),
    'cancel-deletion': t('cancelDeleteHint'),
    'change-owner': t('ownerHint', {
      from: owner?.email ?? ws.owner_user_id,
      to: recipient?.email ?? (target || '…'),
    }),
    'extend-trial': t('trialHint', { days: amount || 0 }),
    'change-plan': t('planHint', {
      from: usage.plan_name,
      to: plan?.name ?? '…',
      interval: t(plan?.is_default_plan ? 'month' : interval),
      charge:
        bill && price ? t('issueInvoice') + ' · ' + fmt.number(price.amount) + ' ₫' : t('applyNow'),
    }),
    overrides: t('overrideHint', { count: Object.keys(values).length }),
    grants: t('grantHint', { amount: amount || 0, meter: bucket ? labels.feature(bucket) : '…' }),
    export: t('archiveHint'),
  }[action];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid) return;
    const input = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { reason: reason.trim() };
    if (destructive) body.confirm_slug = slug;
    if (action === 'change-owner') body.target_user_id = target;
    if (action === 'extend-trial') body.days = amount;
    if (action === 'change-plan')
      Object.assign(body, {
        plan_code: planCode,
        interval: plan?.is_default_plan ? 'month' : interval,
        invoice: bill,
      });
    if (action === 'grants')
      Object.assign(body, { bucket_key: bucket, amount, expires_at: expiryDate?.toISOString() });
    if (action === 'overrides')
      Object.assign(body, { values, expires_at: expiryDate?.toISOString() ?? null });
    const fingerprint = JSON.stringify(body);
    if (submission.current?.fingerprint !== fingerprint)
      submission.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      if (elevated)
        await apiClient.request('/admin/step-up', {
          method: 'POST',
          body: { password: input.get('password'), code: input.get('code') },
        });
      const result = await apiClient.request<{ id: string; invoice_id?: string }>(
        scope + ws.id + '/' + action,
        {
          method: action === 'overrides' ? 'PUT' : 'POST',
          body,
          headers: { 'Idempotency-Key': submission.current.key },
        },
      );
      if (action === 'export') onArchive(result.id);
      else
        pushToast({
          tone: 'success',
          title: t(result.invoice_id ? 'invoiceCreated' : 'updatedWorkspace'),
        });
      await client.invalidateQueries({ queryKey: ['admin', userId, 'workspaces'] });
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiClientError && [401, 403].includes(err.status)
          ? t('verifyFailed')
          : t('changeFailed'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t(action)}
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      description={ws.name === ws.slug ? ws.slug : ws.name + ' · ' + ws.slug}
      className="max-h-[92dvh] overflow-y-auto"
    >
      <form className="grid min-w-0 gap-4" onSubmit={submit}>
        {action === 'change-owner' && (
          <label className={styles.field}>
            {t('nextOwner')}
            <select required value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t(members.length ? 'selectMember' : 'noMember')}</option>
              {members.map((row) => (
                <option key={row.user_id} value={row.user_id}>
                  {row.name} · {row.email ?? row.user_id}
                </option>
              ))}
            </select>
          </label>
        )}
        {action === 'change-plan' && (
          <>
            <label className={styles.field}>
              {t('plan')}
              <select
                value={planCode}
                name="plan_code"
                required
                onChange={(e) => setPlanCode(e.target.value)}
              >
                <option value="">—</option>
                {options.map((row) => (
                  <option key={row.id} value={row.code}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            {plan && !plan.is_default_plan && (
              <>
                <label className={styles.field}>
                  {t('interval')}
                  <select value={interval} onChange={(e) => setInterval(e.target.value)}>
                    {['month', 'year'].map((value) => (
                      <option key={value} value={value}>
                        {t(value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  {t('billingMethod')}
                  <select
                    value={invoice ? 'invoice' : 'direct'}
                    onChange={(e) => setInvoice(e.target.value === 'invoice')}
                  >
                    <option value="invoice">{t('issueInvoice')}</option>
                    <option value="direct">{t('applyNow')}</option>
                  </select>
                </label>
                {!price && <p role="alert">{t('noPrices')}</p>}
              </>
            )}
            {plans.isError && <p role="alert">{t('failed')}</p>}
          </>
        )}
        {action === 'grants' && (
          <label className={styles.field}>
            {t('meter')}
            <select
              name="bucket_key"
              required
              value={bucket}
              onChange={(e) => setBucket(e.target.value)}
            >
              <option value="">—</option>
              {meters.map((row) => (
                <option key={row.id} value={row.bucket_key!}>
                  {labels.feature(row.key)}
                </option>
              ))}
            </select>
          </label>
        )}
        {(action === 'grants' || action === 'extend-trial') && (
          <Input
            name="amount"
            min={1}
            max={action === 'extend-trial' ? 365 : undefined}
            step={1}
            type="number"
            required
            label={t(action === 'grants' ? 'amount' : 'days')}
            value={Number.isFinite(amount) ? amount : ''}
            onChange={(e) => setAmount(e.target.valueAsNumber)}
          />
        )}
        {action === 'overrides' && features.data && (
          <OverrideFields
            data={data}
            values={values}
            features={features.data}
            onChange={setValues}
          />
        )}
        {(action === 'overrides' || action === 'grants') && features.isError && (
          <p role="alert">{t('failed')}</p>
        )}
        {expiring && (
          <Input
            label={t('expiry')}
            type="datetime-local"
            name="expires_at"
            min={localExpiry(new Date(opened).toISOString())}
            required={action === 'grants'}
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
        )}
        <div
          className="rounded-md bg-[var(--color-surface-subtle)] p-3 text-sm [overflow-wrap:anywhere]"
          role="status"
        >
          <strong>{t('preview')}</strong>
          <p className="mt-1">{preview}</p>
          {expiryDate && Number.isFinite(expiryDate.getTime()) && (
            <p>
              {t('expires', {
                time: fmt.dateTime(expiryDate, { dateStyle: 'medium', timeStyle: 'short' }),
              })}
            </p>
          )}
        </div>
        <label className={styles.field}>
          {t('reason')}
          <textarea
            name="reason"
            rows={2}
            minLength={10}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </label>
        {destructive && (
          <Input
            name="confirm_slug"
            label={t('typing', { slug: ws.slug })}
            value={slug}
            autoComplete="off"
            required
            onChange={(e) => setSlug(e.target.value)}
          />
        )}
        {elevated && (
          <>
            <Input
              label={t('password')}
              type="password"
              required
              name="password"
              autoComplete="current-password"
            />
            <Input
              label={t('totp')}
              required
              inputMode="numeric"
              name="code"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-[var(--color-danger)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" type="button" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            disabled={Boolean(invalid) || busy}
            isLoading={busy}
            type="submit"
          >
            {t('confirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

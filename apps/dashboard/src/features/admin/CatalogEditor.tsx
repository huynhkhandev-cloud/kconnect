'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  FEATURE_TYPES,
  type FeatureDto,
  type FeatureType,
  type EntitlementValue,
  type AddOnPackDto,
} from '@kconnect/shared';
import { Button, Input, Dialog, useToastContext } from '@/components/ui';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import { EntitlementInput } from './EntitlementInput';
import {
  changeCatalog,
  changes,
  issuesFor,
  type CatalogEdit,
  type CatalogPlan,
  type CatalogData,
  type Entitlements,
} from './catalog.api';
import styles from './admin.module.css';

function Details({ item }: { item?: CatalogPlan | AddOnPackDto }) {
  const t = useTranslations('admin');
  return (
    <>
      <Input
        label={t('code')}
        name="code"
        required
        minLength={2}
        maxLength={40}
        readOnly={!!item}
        defaultValue={item?.code}
      />
      <Input label={t('name')} name="name" required maxLength={120} defaultValue={item?.name} />
    </>
  );
}

function Description({ value }: { value?: string }) {
  const t = useTranslations('admin');
  return (
    <label className={styles.field}>
      {t('description')}
      <textarea rows={2} name="description" required maxLength={2000} defaultValue={value} />
    </label>
  );
}

function Sort({ value }: { value?: number }) {
  const t = useTranslations('admin');
  return <Input name="sort" label={t('sort')} required type="number" defaultValue={value ?? 0} />;
}

function PlanFields({ plan, data }: { plan?: CatalogPlan; data: CatalogData }) {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  function initial(source?: CatalogPlan): Entitlements {
    return Object.fromEntries(
      data.features.map((f) => [f.key, source?.entitlements[f.key] ?? f.default_value]),
    );
  }
  const [values, setValues] = useState(() => initial(plan));
  const diff = plan ? changes(plan.entitlements, values) : [];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Details item={plan} />
      </div>
      <Description value={plan?.description} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={styles.field}>
          {t('visibility')}
          <select
            name="visibility"
            disabled={plan?.is_default_plan || plan?.code === 'restricted'}
            defaultValue={plan?.visibility ?? 'private'}
          >
            <option value="private">{t('private')}</option>
            <option value="public">{t('public')}</option>
          </select>
        </label>
        <Input
          label={t('trialDays')}
          name="trial_days"
          type="number"
          min={0}
          max={365}
          defaultValue={plan?.trial_days ?? 0}
          required
        />
        <Sort value={plan?.sort} />
      </div>
      {!plan && (
        <label className={styles.field}>
          {t('autoFill')}
          <select
            defaultValue=""
            onChange={(e) => setValues(initial(data.plans.find((p) => p.id === e.target.value)))}
          >
            <option value="">{t('noTemplate')}</option>
            {data.plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · v{p.version}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold">{t('comparison')}</legend>
        {data.features.map((feature) => (
          <EntitlementInput
            key={feature.key}
            feature={feature}
            value={values[feature.key]!}
            onChange={(value) => setValues({ ...values, [feature.key]: value })}
          />
        ))}
      </fieldset>
      {(!plan || diff.length > 0) && (
        <input type="hidden" name="entitlements" value={JSON.stringify(values)} />
      )}
      {diff.length > 0 && (
        <div className="space-y-1 text-sm">
          <strong>
            {t('changes')} · {diff.length}
          </strong>
          <p>{diff.map((key) => labels.feature(key)).join(', ')}</p>
          {plan?.status === 'active' && <p className={styles.muted}>{t('nextVersion')}</p>}
        </div>
      )}
    </>
  );
}

function PackFields({ pack, features }: { pack?: AddOnPackDto; features: FeatureDto[] }) {
  const t = useTranslations('admin');
  const labels = useCatalogLabels();
  return (
    <>
      <Details item={pack} />
      <Description value={pack?.description} />
      <label className={styles.field}>
        {t('bucket')}
        <select name="bucket_key" required defaultValue={pack?.bucket_key}>
          {features
            .filter((f) => f.type === 'meter' && f.bucket_key)
            .map((f) => (
              <option key={f.id} value={f.bucket_key!}>
                {labels.feature(f.key)} · {f.bucket_key}
              </option>
            ))}
        </select>
      </label>
      <Input
        label={t('amount')}
        name="quantity"
        type="number"
        min={1}
        defaultValue={pack?.quantity}
        required
      />
      <Input
        label={t('price')}
        name="price_amount"
        type="number"
        min={0}
        defaultValue={pack?.price_amount}
        required
      />
      <Input
        label={t('validity')}
        name="validity_days"
        type="number"
        min={1}
        defaultValue={pack?.validity_days}
        required
      />
      <label className={styles.actions}>
        <input type="checkbox" name="is_active" defaultChecked={pack?.is_active ?? true} />
        {t('activePack')}
      </label>
    </>
  );
}

function FeatureFields({ feature }: { feature?: FeatureDto }) {
  const t = useTranslations('admin');
  const [type, setType] = useState<FeatureType>(feature?.type ?? 'flag');
  const [allowed, setAllowed] = useState(feature?.allowed_values?.join(', ') ?? '');
  const [value, setValue] = useState<EntitlementValue>(feature?.default_value ?? false);
  const choices = type === 'enum' || type === 'set';
  const options = choices
    ? [
        ...new Set(
          allowed
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ]
    : null;
  function switchType(next: FeatureType) {
    setType(next);
    setAllowed('');
    const defaults = { flag: false, set: [], enum: '', size: 0, gauge: 0, meter: 0 };
    setValue(defaults[next]);
  }
  function editOptions(csv: string) {
    setAllowed(csv);
    const next = csv
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (Array.isArray(value)) setValue(value.filter((option) => next.includes(option)));
    if (typeof value === 'string' && !next.includes(value)) setValue(next[0] ?? '');
  }
  return (
    <>
      <Input
        label={t('key')}
        name="key"
        required
        minLength={2}
        maxLength={64}
        defaultValue={feature?.key}
        readOnly={!!feature}
      />
      <Description value={feature?.description} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={styles.field}>
          {t('type')}
          <select
            value={type}
            disabled={!!feature}
            onChange={(e) => switchType(e.target.value as FeatureType)}
          >
            {FEATURE_TYPES.map((key) => (
              <option key={key} value={key}>
                {t(key === 'meter' ? 'meterType' : key)}
              </option>
            ))}
          </select>
        </label>
        <Input name="unit" maxLength={60} label={t('unit')} defaultValue={feature?.unit ?? ''} />
      </div>
      <input type="hidden" name="type" value={type} />
      {type === 'meter' && (
        <Input
          name="bucket_key"
          minLength={2}
          maxLength={64}
          required
          label={t('bucket')}
          readOnly={!!feature}
          defaultValue={feature?.bucket_key ?? ''}
        />
      )}
      {choices && (
        <Input
          label={t('allowed')}
          required
          value={allowed}
          onChange={(e) => editOptions(e.target.value)}
        />
      )}
      <EntitlementInput
        feature={{ type, key: feature?.key ?? '', allowed_values: options }}
        inputLabel={t('defaultValue')}
        value={value}
        onChange={setValue}
      />
      <input type="hidden" name="allowed_values" value={JSON.stringify(options)} />
      <input type="hidden" name="default_value" value={JSON.stringify(value)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={styles.field}>
          {t('overage')}
          <select name="overage_policy" defaultValue={feature?.overage_policy ?? 'block'}>
            <option value="block">{t('block')}</option>
            <option value="allow_and_flag">{t('allow_and_flag')}</option>
          </select>
        </label>
        <Sort value={feature?.sort} />
      </div>
      <label className={styles.actions}>
        <input type="checkbox" name="is_public" defaultChecked={feature?.is_public} />
        {t('public')}
      </label>
    </>
  );
}

function catalogRequest(editor: CatalogEdit, form: FormData) {
  const body: Record<string, unknown> = Object.fromEntries(form);
  for (const field of [
    'sort',
    'trial_days',
    'amount',
    'quantity',
    'price_amount',
    'validity_days',
  ]) {
    if (form.has(field)) body[field] = Number(form.get(field));
  }
  const plan = 'plan' in editor ? editor.plan : undefined;
  let path = 'plans';
  let method: 'POST' | 'PUT' = 'POST';
  switch (editor.op) {
    case 'editPlan':
    case 'newPlan':
      if (plan) {
        method = 'PUT';
        path += '/' + plan.id;
        delete body.code;
      }
      if (form.has('entitlements'))
        body.entitlements = JSON.parse(String(form.get('entitlements')));
      break;
    case 'newPrice':
    case 'publish':
    case 'archivePlan': {
      const route = { newPrice: 'prices', publish: 'publish', archivePlan: 'archive' }[editor.op];
      path += '/' + editor.plan.id + '/' + route;
      break;
    }
    case 'newFeature':
    case 'editFeature':
      path = 'features';
      body.is_public = form.has('is_public');
      body.unit = String(form.get('unit')).trim() || null;
      body.bucket_key = form.get('bucket_key');
      body.default_value = JSON.parse(String(form.get('default_value')));
      body.allowed_values = JSON.parse(String(form.get('allowed_values')));
      break;
    case 'newPack':
    case 'editPack':
      path = 'add-on-packs';
      if (editor.op === 'editPack') {
        path += '/' + editor.pack.id;
        method = 'PUT';
      }
      body.is_active = form.has('is_active');
      break;
  }
  return { body, method, path };
}

export function CatalogEditor({
  editor,
  data,
  close,
}: {
  editor: CatalogEdit;
  data: CatalogData;
  close: () => void;
}) {
  const t = useTranslations('admin');
  const { pushToast } = useToastContext();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const submission = useRef<{ key: string; fingerprint: string } | null>(null);
  const pending = useRef(false);
  const { op } = editor;
  const plan = 'plan' in editor ? editor.plan : undefined;
  const confirmation = op === 'publish' || op === 'archivePlan';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || reason.trim().length < 10) return;
    const { body, path, method } = catalogRequest(editor, new FormData(event.currentTarget));
    const fingerprint = JSON.stringify(body);
    if (submission.current?.fingerprint !== fingerprint)
      submission.current = { key: crypto.randomUUID(), fingerprint };
    pending.current = true;
    setBusy(true);
    setErrors([]);
    try {
      await changeCatalog(path, method, body, submission.current.key);
      await client.invalidateQueries({ queryKey: ['admin'] });
      pushToast({ tone: 'success', title: t('saved') });
      close();
    } catch (error) {
      setErrors(issuesFor(error, t('changeFailed')));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={t(op)}
      description={plan?.name ?? t('reasonHint')}
      className={
        'max-h-[92dvh] overflow-y-auto [overflow-wrap:anywhere] ' +
        (op === 'editPlan' || op === 'newPlan' ? 'max-w-3xl!' : '')
      }
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <form onSubmit={submit} className="grid min-w-0 grid-cols-1 gap-4">
        {(op === 'editPlan' || op === 'newPlan') && <PlanFields data={data} plan={plan} />}
        {(op === 'editFeature' || op === 'newFeature') && (
          <FeatureFields feature={op === 'editFeature' ? editor.feature : undefined} />
        )}
        {(op === 'editPack' || op === 'newPack') && (
          <PackFields features={data.features} pack={op === 'editPack' ? editor.pack : undefined} />
        )}
        {confirmation && (
          <p className="text-sm">
            {t(op === 'publish' ? 'publishHint' : 'archivePlanHint', { plan: editor.plan.name })}
          </p>
        )}
        {op === 'newPrice' && (
          <>
            <p className={styles.muted}>{t('priceHint')}</p>
            <label className={styles.field}>
              {t('interval')}
              <select name="interval">
                <option value="month">{t('month')}</option>
                <option value="year">{t('year')}</option>
              </select>
            </label>
            <Input label={t('price')} name="amount" type="number" min={0} required />
          </>
        )}
        <Input
          label={t('reason')}
          name="reason"
          value={reason}
          minLength={10}
          maxLength={500}
          required
          onChange={(e) => setReason(e.target.value)}
        />
        {errors.length > 0 && (
          <ul
            role="alert"
            className="max-h-44 space-y-1 overflow-y-auto text-sm text-[var(--color-danger)]"
          >
            {errors.map((issue, index) => (
              <li key={index}>{issue}</li>
            ))}
          </ul>
        )}
        <div className={styles.actions}>
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>
            {t('cancel')}
          </Button>
          <Button type="submit" isLoading={busy} disabled={reason.trim().length < 10}>
            {t(confirmation ? op : 'save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

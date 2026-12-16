'use client';

import { useTranslations } from 'next-intl';
import type { EntitlementValue, FeatureDto } from '@kconnect/shared';
import { Input } from '@/components/ui';
import { useCatalogLabels } from '@/features/billing/catalog-labels';
import styles from './admin.module.css';

export function EntitlementInput({
  feature,
  value,
  onChange,
  inputLabel,
}: {
  feature: Pick<FeatureDto, 'key' | 'type' | 'allowed_values'>;
  inputLabel?: string;
  value: EntitlementValue;
  onChange: (value: EntitlementValue) => void;
}) {
  const labels = useCatalogLabels();
  const t = useTranslations('admin');
  const label = inputLabel ?? labels.feature(feature.key);
  const options = feature.allowed_values ?? [];
  if (feature.type === 'flag')
    return (
      <label className={styles.field}>
        {label}
        <select value={String(value)} onChange={(e) => onChange(e.target.value === 'true')}>
          <option value="true">{t('enabled')}</option>
          <option value="false">{t('disabled')}</option>
        </select>
      </label>
    );
  if (feature.type === 'enum')
    return (
      <label className={styles.field}>
        {label}
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {options.map((option) => (
            <option key={option} value={option}>
              {labels.option(option)}
            </option>
          ))}
        </select>
      </label>
    );
  if (feature.type === 'set') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-2 font-medium">{label}</legend>
        {options.map((option) => (
          <label key={option} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={selected.includes(option)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...selected, option]
                    : selected.filter((item) => item !== option),
                )
              }
            />
            {labels.option(option)}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <Input
      type="number"
      label={label}
      min={-1}
      step={1}
      required
      hint={'−1 = ' + t('noLimit')}
      value={typeof value === 'number' && Number.isFinite(value) ? value : ''}
      onChange={(e) => onChange(e.target.valueAsNumber)}
    />
  );
}

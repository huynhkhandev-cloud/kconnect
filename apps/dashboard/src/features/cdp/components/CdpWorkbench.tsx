'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CDP_FIELD_TYPES,
  CDP_NORMALIZERS,
  type CdpFieldType,
  type CdpNormalizer,
} from '@kconnect/shared';
import { Database, Filter, RotateCcw, Upload, Users } from 'lucide-react';
import { Badge, Button, EmptyState, Input, Skeleton, useToastContext } from '@/components/ui';
import { cn } from '@/lib/utils/cn.util';
import {
  CDP_CUSTOMERS_QUERY_KEY,
  CDP_FIELDS_QUERY_KEY,
  CDP_IMPORTS_QUERY_KEY,
  CDP_SEGMENTS_QUERY_KEY,
  createCdpField,
  createCdpImport,
  createCdpSegment,
  listCdpCustomers,
  listCdpFields,
  listCdpImports,
  listCdpSegments,
  rollbackCdpImport,
  runCdpImport,
  updateCdpImportMapping,
} from '../api/cdp.api';

type CdpTab = 'fields' | 'imports' | 'customers' | 'segments';

export function CdpWorkbench() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [activeTab, setActiveTab] = useState<CdpTab>('fields');

  // Dynamic field form
  const [fieldKey, setFieldKey] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState<CdpFieldType>('text');
  const [fieldNormalizer, setFieldNormalizer] = useState<CdpNormalizer>('none');
  const [isIdentifier, setIsIdentifier] = useState(false);
  const [isFilterable, setIsFilterable] = useState(true);

  // Import CSV form
  const [csvFilename, setCsvFilename] = useState('customers.csv');
  const [csvText, setCsvText] = useState('');
  const [enableAiRepair, setEnableAiRepair] = useState(false);

  // Segment form
  const [segmentName, setSegmentName] = useState('');
  const [segmentField, setSegmentField] = useState('tier');
  const [segmentValue, setSegmentValue] = useState('vip');

  const fieldsQuery = useQuery({ queryKey: CDP_FIELDS_QUERY_KEY, queryFn: listCdpFields });
  const importsQuery = useQuery({
    queryKey: CDP_IMPORTS_QUERY_KEY,
    queryFn: listCdpImports,
    enabled: activeTab === 'imports',
  });
  const customersQuery = useQuery({
    queryKey: CDP_CUSTOMERS_QUERY_KEY,
    queryFn: listCdpCustomers,
    enabled: activeTab === 'customers',
  });
  const segmentsQuery = useQuery({
    queryKey: CDP_SEGMENTS_QUERY_KEY,
    queryFn: listCdpSegments,
    enabled: activeTab === 'segments',
  });

  const createFieldMutation = useMutation({
    mutationFn: () =>
      createCdpField({
        key: fieldKey.trim(),
        label: fieldLabel.trim(),
        type: fieldType,
        options: [],
        is_identifier: isIdentifier,
        is_pii: fieldType === 'phone' || fieldType === 'email',
        is_filterable: isFilterable,
        required: false,
        normalizer: fieldNormalizer,
      }),
    onSuccess: () => {
      setFieldKey('');
      setFieldLabel('');
      void queryClient.invalidateQueries({ queryKey: CDP_FIELDS_QUERY_KEY });
      pushToast({ title: 'Dynamic field created', tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Field creation failed',
        description: err instanceof Error ? err.message : 'Check key format & plan limits',
        tone: 'danger',
      });
    },
  });

  const importAndRunMutation = useMutation({
    mutationFn: async () => {
      const uploaded = await createCdpImport({
        filename: csvFilename.trim() || 'customers.csv',
        csv_text: csvText,
        sheet_name: 'Sheet1',
        header_row_index: 0,
      });
      await updateCdpImportMapping(uploaded.batch.id, {
        mapping: uploaded.suggested_mapping,
        duplicate_policy: 'merge',
        default_consent_status: 'opted_in',
        tags: ['dashboard_import'],
        enable_ai_repair: enableAiRepair,
      });
      return runCdpImport(uploaded.batch.id);
    },
    onSuccess: (res) => {
      setCsvText('');
      void queryClient.invalidateQueries({ queryKey: CDP_IMPORTS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: CDP_CUSTOMERS_QUERY_KEY });
      pushToast({
        title: 'Medallion import completed',
        description: `Gold created: ${res.counters.gold_created}, Needs review: ${res.counters.needs_review}`,
        tone: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Import failed',
        description: err instanceof Error ? err.message : 'Check CSV format & plan entitlements',
        tone: 'danger',
      });
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: rollbackCdpImport,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: CDP_IMPORTS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: CDP_CUSTOMERS_QUERY_KEY });
      pushToast({
        title: 'Batch rolled back',
        description: `${res.gold_deleted} Gold customer(s) reverted.`,
        tone: 'info',
      });
    },
  });

  const createSegmentMutation = useMutation({
    mutationFn: () =>
      createCdpSegment({
        name: segmentName.trim(),
        mode: 'dynamic',
        match: 'all',
        conditions: [{ field: segmentField.trim(), op: 'eq', value: segmentValue.trim() }],
      }),
    onSuccess: () => {
      setSegmentName('');
      void queryClient.invalidateQueries({ queryKey: CDP_SEGMENTS_QUERY_KEY });
      pushToast({ title: 'Segment created', tone: 'success' });
    },
  });

  const handleFieldSubmit = (e: FormEvent) => {
    e.preventDefault();
    createFieldMutation.mutate();
  };

  const handleImportSubmit = (e: FormEvent) => {
    e.preventDefault();
    importAndRunMutation.mutate();
  };

  const handleSegmentSubmit = (e: FormEvent) => {
    e.preventDefault();
    createSegmentMutation.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--color-ink)]">
          <Database className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
          Customer Data Platform (CDP)
        </h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Define per-workspace dynamic schemas, import CSV/Excel through Bronze → Silver → Gold with
          optional AI repair, manage unified customer profiles, and build dynamic segments.
        </p>
      </header>

      <div
        role="tablist"
        aria-label="CDP sections"
        className="flex flex-wrap gap-2 border-b border-[var(--color-border)] pb-2"
      >
        {(
          [
            { key: 'fields', label: 'Dynamic Schema', icon: Database },
            { key: 'imports', label: 'Import Pipeline', icon: Upload },
            { key: 'customers', label: 'Gold Customers', icon: Users },
            { key: 'segments', label: 'Segments', icon: Filter },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium cursor-pointer',
                activeTab === tab.key
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
                  : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-subtle)]',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: DYNAMIC FIELDS */}
      {activeTab === 'fields' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleFieldSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">Add Dynamic Field</h2>
            <Input
              aria-label="Field key"
              placeholder="Field key (snake_case, e.g. phone_number)"
              value={fieldKey}
              onChange={(e) => setFieldKey(e.target.value)}
              required
            />
            <Input
              aria-label="Field label"
              placeholder="Display label (e.g. Số điện thoại)"
              value={fieldLabel}
              onChange={(e) => setFieldLabel(e.target.value)}
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Field type"
                value={fieldType}
                onChange={(e) => setFieldType(e.target.value as CdpFieldType)}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                {CDP_FIELD_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                aria-label="Normalizer"
                value={fieldNormalizer}
                onChange={(e) => setFieldNormalizer(e.target.value as CdpNormalizer)}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 text-sm text-[var(--color-ink)]"
              >
                {CDP_NORMALIZERS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-4 text-xs text-[var(--color-ink)]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isIdentifier}
                  onChange={(e) => setIsIdentifier(e.target.checked)}
                />
                <span>Identifier</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isFilterable}
                  onChange={(e) => setIsFilterable(e.target.checked)}
                />
                <span>Filterable</span>
              </label>
            </div>
            <Button type="submit" size="sm" isLoading={createFieldMutation.isPending}>
              Create Field
            </Button>
          </form>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Workspace Field Definitions ({fieldsQuery.data?.items.length ?? 0})
            </h2>
            {fieldsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (fieldsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No dynamic fields yet"
                description="Create phone, email, or custom attributes before importing CSV data."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-xs">
                {fieldsQuery.data?.items.map((f) => (
                  <li key={f.id} className="flex items-center justify-between py-2">
                    <div>
                      <span className="font-medium text-[var(--color-ink)]">{f.label}</span>{' '}
                      <code className="text-[11px] text-[var(--color-ink-muted)]">{f.key}</code>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge tone="info">{f.type}</Badge>
                      {f.is_identifier && <Badge tone="success">ID</Badge>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: IMPORT PIPELINE */}
      {activeTab === 'imports' && (
        <div className="space-y-5">
          <form
            onSubmit={handleImportSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Import CSV (Bronze → Silver → Gold)
            </h2>
            <Input
              aria-label="Import filename"
              value={csvFilename}
              onChange={(e) => setCsvFilename(e.target.value)}
              placeholder="customers.csv"
            />
            <textarea
              aria-label="CSV content"
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Họ tên,SĐT,Email&#10;Nguyễn Văn An,0901234567,an@acme.vn"
              required
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-xs text-[var(--color-ink)]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--color-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableAiRepair}
                  onChange={(e) => setEnableAiRepair(e.target.checked)}
                />
                <span>Enable AI repair for invalid cells (consumes ai_credits)</span>
              </label>
              <Button type="submit" size="sm" isLoading={importAndRunMutation.isPending}>
                Upload, Map &amp; Run Pipeline
              </Button>
            </div>
          </form>

          <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
            {importsQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (importsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No import batches yet"
                description="Paste CSV rows above to run."
              />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">File</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Rows</th>
                    <th className="px-4 py-2.5">Gold Created</th>
                    <th className="px-4 py-2.5">Review</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {importsQuery.data?.items.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">
                        {b.filename}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={b.status === 'completed' ? 'success' : 'neutral'}>
                          {b.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">{b.counters.total_rows}</td>
                      <td className="px-4 py-2.5">{b.counters.gold_created}</td>
                      <td className="px-4 py-2.5">{b.counters.needs_review}</td>
                      <td className="px-4 py-2.5 text-right">
                        {b.status === 'completed' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                            onClick={() => rollbackMutation.mutate(b.id)}
                          >
                            Rollback
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: GOLD CUSTOMERS */}
      {activeTab === 'customers' && (
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] overflow-x-auto">
          {customersQuery.isLoading ? (
            <div className="p-4">
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (customersQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              title="No Gold customers yet"
              description="Run an import pipeline to resolve and promote customer profiles."
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--color-border)] text-[var(--color-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Customer ID</th>
                  <th className="px-4 py-2.5">Attributes</th>
                  <th className="px-4 py-2.5">Tags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {customersQuery.data?.items.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--color-ink-muted)]">
                      {c.id.slice(-8)}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--color-ink)]">
                      {Object.entries(c.attributes)
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(' · ')}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {c.tags.map((t) => (
                          <Badge key={t} tone="neutral">
                            {t}
                          </Badge>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 4: SEGMENTS */}
      {activeTab === 'segments' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleSegmentSubmit}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Create Dynamic Segment
            </h2>
            <Input
              aria-label="Segment name"
              placeholder="e.g. VIP Customers"
              value={segmentName}
              onChange={(e) => setSegmentName(e.target.value)}
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <Input
                aria-label="Condition field"
                placeholder="Field key (e.g. tier)"
                value={segmentField}
                onChange={(e) => setSegmentField(e.target.value)}
                required
              />
              <Input
                aria-label="Condition value"
                placeholder="Value (e.g. vip)"
                value={segmentValue}
                onChange={(e) => setSegmentValue(e.target.value)}
                required
              />
            </div>
            <Button type="submit" size="sm" isLoading={createSegmentMutation.isPending}>
              Create Segment
            </Button>
          </form>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Saved Segments ({segmentsQuery.data?.items.length ?? 0})
            </h2>
            {segmentsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (segmentsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No segments yet"
                description="Build dynamic segments to target marketing campaigns."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-xs">
                {segmentsQuery.data?.items.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-[var(--color-ink)]">{s.name}</div>
                      <div className="text-[11px] text-[var(--color-ink-muted)]">
                        {s.mode} · match {s.match}
                      </div>
                    </div>
                    <Badge tone="info">{s.lastCount} customers</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

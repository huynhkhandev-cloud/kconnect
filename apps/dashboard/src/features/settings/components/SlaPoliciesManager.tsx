'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ApiClientError } from '@/lib/http/api.client';
import {
  createSlaPolicy,
  deleteSlaPolicy,
  listBusinessHours,
  listSlaPolicies,
} from '../api/settings.api';

export function SlaPoliciesManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const canRead = useAuthStore((s) => s.permissions.includes('settings:read'));
  const canWrite = useAuthStore((s) => s.permissions.includes('settings:write'));

  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [bhOnly, setBhOnly] = useState(true);
  const [bhId, setBhId] = useState('__default__');
  const [threshold, setThreshold] = useState(80);
  const [urgentFr, setUrgentFr] = useState(15);
  const [urgentRes, setUrgentRes] = useState(120);
  const [highFr, setHighFr] = useState(30);
  const [highRes, setHighRes] = useState(240);
  const [normalFr, setNormalFr] = useState(60);
  const [normalRes, setNormalRes] = useState(480);
  const [lowFr, setLowFr] = useState(120);
  const [lowRes, setLowRes] = useState(1440);

  const {
    data: policies = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['settings-sla-policies'],
    queryFn: listSlaPolicies,
    enabled: canRead,
  });

  const { data: schedules = [] } = useQuery({
    queryKey: ['settings-business-hours'],
    queryFn: listBusinessHours,
    enabled: canRead,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createSlaPolicy({
        name: name.trim(),
        is_default: isDefault,
        is_active: true,
        conditions: null,
        business_hours_only: bhOnly,
        business_hours_id: bhId === '__default__' ? null : bhId,
        at_risk_threshold_percent: threshold,
        pause_on_statuses: ['pending'],
        targets: {
          urgent: { first_response_minutes: urgentFr, resolution_minutes: urgentRes },
          high: { first_response_minutes: highFr, resolution_minutes: highRes },
          normal: { first_response_minutes: normalFr, resolution_minutes: normalRes },
          low: { first_response_minutes: lowFr, resolution_minutes: lowRes },
        },
      }),
    onSuccess: () => {
      setName('');
      pushToast({ title: 'SLA policy created', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-sla-policies'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to save SLA policy',
        description: err instanceof ApiClientError ? err.message : 'Check targets',
        tone: 'danger',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteSlaPolicy,
    onSuccess: () => {
      pushToast({ title: 'SLA policy deleted', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-sla-policies'] });
    },
  });

  if (!canRead) {
    return <ErrorBanner message="Only managers and administrators can view SLA policies." />;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) createMutation.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">SLA Policies</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Define first-response and resolution targets per priority, respecting business hours and
          pausing on pending tickets.
        </p>
      </div>

      {canWrite && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              label="Policy name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Standard Business SLA"
              required
            />
            <Select
              label="Business hours schedule"
              value={bhId}
              onValueChange={setBhId}
              options={[
                { value: '__default__', label: 'Workspace default schedule' },
                ...schedules.map((s) => ({ value: s.id, label: `${s.name} (${s.time_zone})` })),
              ]}
            />
            <Input
              label="At-risk threshold (%)"
              type="number"
              min={10}
              max={99}
              value={String(threshold)}
              onChange={(e) => setThreshold(Number(e.target.value) || 80)}
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-4 text-xs">
            {(
              [
                ['Urgent', urgentFr, setUrgentFr, urgentRes, setUrgentRes],
                ['High', highFr, setHighFr, highRes, setHighRes],
                ['Normal', normalFr, setNormalFr, normalRes, setNormalRes],
                ['Low', lowFr, setLowFr, lowRes, setLowRes],
              ] as const
            ).map(([label, fr, setFr, res, setRes]) => (
              <div
                key={label}
                className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5"
              >
                <span className="font-semibold text-[var(--color-ink)] block">{label}</span>
                <Input
                  label="First reply (min)"
                  type="number"
                  min={1}
                  value={String(fr)}
                  onChange={(e) => setFr(Number(e.target.value) || 1)}
                />
                <Input
                  label="Resolution (min)"
                  type="number"
                  min={1}
                  value={String(res)}
                  onChange={(e) => setRes(Number(e.target.value) || 1)}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4 text-xs text-[var(--color-ink)]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bhOnly}
                  onChange={(e) => setBhOnly(e.target.checked)}
                />
                Count business hours only
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                Default workspace policy
              </label>
            </div>
            <Button
              type="submit"
              isLoading={createMutation.isPending}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Save SLA Policy
            </Button>
          </div>
        </form>
      )}

      {error ? (
        <ErrorBanner message="Failed to load SLA policies" />
      ) : isLoading ? (
        <Skeleton className="h-28" />
      ) : policies.length === 0 ? (
        <EmptyState
          icon={<AlarmClock className="h-5 w-5" />}
          title="No SLA policies configured"
          description="Create an SLA policy to track first response and resolution timers."
        />
      ) : (
        <div className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)]">
          {policies.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--color-ink)]">{p.name}</span>
                  {p.is_default && <Badge tone="success">Default</Badge>}
                  <Badge tone="info">{p.business_hours_only ? 'Business hours' : '24/7'}</Badge>
                  <Badge tone="warning">At-risk @ {p.at_risk_threshold_percent}%</Badge>
                </div>
                <p className="font-mono text-xs text-[var(--color-ink-muted)]">
                  Urgent {p.targets.urgent.first_response_minutes}m/
                  {p.targets.urgent.resolution_minutes}m · High{' '}
                  {p.targets.high.first_response_minutes}m/{p.targets.high.resolution_minutes}m ·
                  Normal {p.targets.normal.first_response_minutes}m/
                  {p.targets.normal.resolution_minutes}m · Low{' '}
                  {p.targets.low.first_response_minutes}m/{p.targets.low.resolution_minutes}m
                </p>
              </div>
              {canWrite && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete SLA policy ${p.name}`}
                  onClick={() => deleteMutation.mutate(p.id)}
                >
                  <Trash2 className="h-4 w-4 text-rose-500" />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CONDITION_OPERATORS,
  TICKET_PRIORITIES,
  type ConditionItemDto,
  type ConditionMatchMode,
  type ConditionOperator,
  type SimulateRoutingResponse,
  type TicketPriority,
} from '@kconnect/shared';
import { ArrowDown, ArrowUp, GitBranch, Play, Plus, Trash2 } from 'lucide-react';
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
  createRoutingRule,
  deleteRoutingRule,
  listCategories,
  listRoutingRules,
  listTeams,
  reorderRoutingRules,
  simulateRouting,
} from '../api/settings.api';

const FIELD_OPTIONS = [
  { value: 'message.content', label: 'Message content' },
  { value: 'source.page_url', label: 'Page URL' },
  { value: 'source.country', label: 'Country' },
  { value: 'channel.type', label: 'Channel type' },
  { value: 'contact.email_domain', label: 'Contact email domain' },
  { value: 'contact.custom_fields.plan', label: 'Contact plan (custom)' },
  { value: 'ticket.priority', label: 'Ticket priority' },
  { value: 'ticket.subject', label: 'Ticket subject' },
  { value: 'time.is_within_business_hours', label: 'Within business hours' },
];

interface DraftCondition {
  field: string;
  operator: ConditionOperator;
  value: string;
}

export function RoutingRulesManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const canWriteSettings = useAuthStore((s) => s.permissions.includes('settings:write'));

  // Rule builder form
  const [name, setName] = useState('');
  const [matchMode, setMatchMode] = useState<ConditionMatchMode>('all');
  const [conditions, setConditions] = useState<DraftCondition[]>([
    { field: 'message.content', operator: 'contains', value: '' },
  ]);
  const [targetTeamId, setTargetTeamId] = useState('__none__');
  const [targetPriority, setTargetPriority] = useState('__none__');
  const [targetCategoryId, setTargetCategoryId] = useState('__none__');
  const [stopOnMatch, setStopOnMatch] = useState(true);

  // Simulator form
  const [simPageUrl, setSimPageUrl] = useState('https://shop.example.com/billing');
  const [simEmail, setSimEmail] = useState('buyer@enterprise.io');
  const [simMessage, setSimMessage] = useState('I need a refund on my invoice');
  const [simPlan, setSimPlan] = useState('enterprise');
  const [simResult, setSimResult] = useState<SimulateRoutingResponse | null>(null);

  const {
    data: rules = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['settings-routing-rules'],
    queryFn: listRoutingRules,
    enabled: canWriteSettings,
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['settings-teams'],
    queryFn: listTeams,
    enabled: canWriteSettings,
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['settings-categories'],
    queryFn: () => listCategories(false),
    enabled: canWriteSettings,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const items: ConditionItemDto[] = conditions.map((c) => {
        if (c.operator === 'is_true' || c.operator === 'is_false' || c.operator === 'exists') {
          return { field: c.field, operator: c.operator };
        }
        if (c.operator === 'in' || c.operator === 'not_in') {
          return {
            field: c.field,
            operator: c.operator,
            value: c.value
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean),
          };
        }
        return { field: c.field, operator: c.operator, value: c.value };
      });

      return createRoutingRule({
        name: name.trim(),
        position: rules.length,
        is_active: true,
        conditions: { match: matchMode, items },
        target: {
          ...(targetTeamId !== '__none__' ? { team_id: targetTeamId } : {}),
          ...(targetPriority !== '__none__' ? { priority: targetPriority as TicketPriority } : {}),
          ...(targetCategoryId !== '__none__' ? { category_id: targetCategoryId } : {}),
        },
        stop_on_match: stopOnMatch,
      });
    },
    onSuccess: () => {
      setName('');
      setConditions([{ field: 'message.content', operator: 'contains', value: '' }]);
      setTargetTeamId('__none__');
      setTargetPriority('__none__');
      setTargetCategoryId('__none__');
      pushToast({ title: 'Routing rule created', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-routing-rules'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to create rule',
        description: err instanceof ApiClientError ? err.message : 'Check conditions and target',
        tone: 'danger',
      });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: reorderRoutingRules,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings-routing-rules'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRoutingRule,
    onSuccess: () => {
      pushToast({ title: 'Routing rule deleted', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['settings-routing-rules'] });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: () =>
      simulateRouting({
        channel_type: 'web_chat',
        source: { page_url: simPageUrl.trim() || null },
        contact: {
          email: simEmail.trim() || null,
          custom_fields: simPlan.trim() ? { plan: simPlan.trim() } : {},
        },
        message: { content: simMessage },
      }),
    onSuccess: (data) => {
      setSimResult(data);
    },
    onError: (err) => {
      pushToast({
        title: 'Simulation failed',
        description: err instanceof ApiClientError ? err.message : 'Check payload',
        tone: 'danger',
      });
    },
  });

  if (!canWriteSettings) {
    return <ErrorBanner message="Only administrators can configure routing rules." />;
  }

  const teamNameById = new Map(teams.map((t) => [t.id, t.name]));

  const handleMove = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= rules.length) return;
    const reordered = [...rules];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(targetIdx, 0, moved);
    reorderMutation.mutate({
      items: reordered.map((r, pos) => ({ id: r.id, position: pos })),
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createMutation.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">Routing Rules & Simulator</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Route incoming tickets to teams in priority order, compose overrides, and dry-run payloads
          before going live.
        </p>
      </div>

      {/* Rule Builder */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Input
              label="Rule name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Refund inquiries -> Billing Team"
              required
            />
          </div>
          <Select
            label="Match mode"
            value={matchMode}
            onValueChange={(v) => setMatchMode(v as ConditionMatchMode)}
            options={[
              { value: 'all', label: 'Match ALL conditions (AND)' },
              { value: 'any', label: 'Match ANY condition (OR)' },
            ]}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--color-ink)]">Conditions</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={() =>
                setConditions((prev) => [
                  ...prev,
                  { field: 'source.page_url', operator: 'contains', value: '' },
                ])
              }
            >
              Add condition
            </Button>
          </div>
          {conditions.map((cond, idx) => (
            <div key={idx} className="grid gap-2 sm:grid-cols-12 items-end">
              <div className="sm:col-span-4">
                <Select
                  ariaLabel={`Condition ${idx + 1} field`}
                  value={cond.field}
                  onValueChange={(v) =>
                    setConditions((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, field: v } : item)),
                    )
                  }
                  options={FIELD_OPTIONS}
                />
              </div>
              <div className="sm:col-span-3">
                <Select
                  ariaLabel={`Condition ${idx + 1} operator`}
                  value={cond.operator}
                  onValueChange={(v) =>
                    setConditions((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, operator: v as ConditionOperator } : item,
                      ),
                    )
                  }
                  options={CONDITION_OPERATORS.map((op) => ({ value: op, label: op }))}
                />
              </div>
              <div className="sm:col-span-4">
                <Input
                  aria-label={`Condition ${idx + 1} value`}
                  value={cond.value}
                  disabled={
                    cond.operator === 'is_true' ||
                    cond.operator === 'is_false' ||
                    cond.operator === 'exists'
                  }
                  onChange={(e) =>
                    setConditions((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="Value (comma-separated for in)"
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove condition ${idx + 1}`}
                  disabled={conditions.length === 1}
                  onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label="Target team"
            value={targetTeamId}
            onValueChange={setTargetTeamId}
            options={[
              { value: '__none__', label: 'Do not override team' },
              ...teams.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          <Select
            label="Override priority"
            value={targetPriority}
            onValueChange={setTargetPriority}
            options={[
              { value: '__none__', label: 'Keep default priority' },
              ...TICKET_PRIORITIES.map((p) => ({ value: p, label: p })),
            ]}
          />
          <Select
            label="Override category"
            value={targetCategoryId}
            onValueChange={setTargetCategoryId}
            options={[
              { value: '__none__', label: 'Keep default category' },
              ...categories.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[var(--color-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={stopOnMatch}
              onChange={(e) => setStopOnMatch(e.target.checked)}
            />
            Stop evaluating subsequent rules on match
          </label>
          <Button
            type="submit"
            isLoading={createMutation.isPending}
            disabled={
              !name.trim() ||
              (targetTeamId === '__none__' &&
                targetPriority === '__none__' &&
                targetCategoryId === '__none__')
            }
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Create Rule
          </Button>
        </div>
      </form>

      {/* Ordered Rules List */}
      {error ? (
        <ErrorBanner message="Failed to load routing rules" />
      ) : isLoading ? (
        <Skeleton className="h-32" />
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="h-5 w-5" />}
          title="No routing rules yet"
          description="Tickets currently fall back to category, channel, or global default teams."
        />
      ) : (
        <div className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)]">
          {rules.map((rule, index) => (
            <div
              key={rule.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-[var(--color-ink-muted)]">
                    #{index + 1}
                  </span>
                  <span className="font-semibold text-[var(--color-ink)]">{rule.name}</span>
                  <Badge tone={rule.stop_on_match ? 'info' : 'warning'}>
                    {rule.stop_on_match ? 'stop on match' : 'continue'}
                  </Badge>
                  {rule.target.team_id && (
                    <Badge tone="success">
                      Team: {teamNameById.get(rule.target.team_id) ?? rule.target.team_id}
                    </Badge>
                  )}
                  {rule.target.priority && (
                    <Badge tone="neutral">Priority: {rule.target.priority}</Badge>
                  )}
                </div>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  Match {rule.conditions.match.toUpperCase()}:{' '}
                  {rule.conditions.items
                    .map((i) =>
                      `${i.field} ${i.operator} ${i.value !== undefined ? String(i.value) : ''}`.trim(),
                    )
                    .join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${rule.name} up`}
                  disabled={index === 0}
                  onClick={() => handleMove(index, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${rule.name} down`}
                  disabled={index === rules.length - 1}
                  onClick={() => handleMove(index, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${rule.name}`}
                  onClick={() => deleteMutation.mutate(rule.id)}
                >
                  <Trash2 className="h-4 w-4 text-rose-500" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Simulator Panel */}
      <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">Routing Simulator</h2>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Dry-run routing rules and agent assignment with zero side effects.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            isLoading={simulateMutation.isPending}
            leftIcon={<Play className="h-3.5 w-3.5" />}
            onClick={() => simulateMutation.mutate()}
          >
            Simulate
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Sample page URL"
            value={simPageUrl}
            onChange={(e) => setSimPageUrl(e.target.value)}
          />
          <Input
            label="Sample contact email"
            value={simEmail}
            onChange={(e) => setSimEmail(e.target.value)}
          />
          <Input
            label="Sample first message"
            value={simMessage}
            onChange={(e) => setSimMessage(e.target.value)}
          />
          <Input
            label="Sample contact plan (custom field)"
            value={simPlan}
            onChange={(e) => setSimPlan(e.target.value)}
          />
        </div>

        {simResult && (
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-xs space-y-1">
            <div className="flex flex-wrap gap-2">
              <Badge tone="info">Source: {simResult.selection_source}</Badge>
              <Badge tone="success">
                Team:{' '}
                {simResult.selected_team_id
                  ? (teamNameById.get(simResult.selected_team_id) ?? simResult.selected_team_id)
                  : 'None'}
              </Badge>
              {simResult.suggested_priority && (
                <Badge tone="warning">Priority: {simResult.suggested_priority}</Badge>
              )}
              <Badge tone="neutral">Reason: {simResult.assignment_reason}</Badge>
            </div>
            <p className="text-[var(--color-ink-muted)]">
              Matched rules:{' '}
              {simResult.matched_rules.length > 0
                ? simResult.matched_rules.map((m) => m.rule_name).join(' → ')
                : 'None'}
              {' · '}Candidate agents: {simResult.candidate_agent_ids.length}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

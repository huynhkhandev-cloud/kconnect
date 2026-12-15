'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_TRIGGERS,
  CONDITION_OPERATORS,
  type AutomationActionType,
  type AutomationRuleResponse,
  type AutomationTemplateResponse,
  type AutomationTestResponse,
  type AutomationTrigger,
  type ConditionOperator,
} from '@kconnect/shared';
import { History, Play, Plus, Sparkles, Trash2, Zap } from 'lucide-react';
import { Badge, Button, Dialog, EmptyState, Input, Select, useToastContext } from '@/components/ui';
import { ApiClientError } from '@/lib/http/api.client';
import {
  createAutomationRule,
  deleteAutomationRule,
  listAutomationRules,
  listAutomationRuns,
  listAutomationTemplates,
  testAutomationRule,
  updateAutomationRule,
} from '../api/settings.api';

export function AutomationRulesManager() {
  const qc = useQueryClient();
  const { pushToast } = useToastContext();

  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<AutomationTrigger>('ticket.created');
  const [condField, setCondField] = useState('message.content');
  const [condOp, setCondOp] = useState<ConditionOperator>('matches');
  const [condValue, setCondValue] = useState('');
  const [actionType, setActionType] = useState<AutomationActionType>('set_field');
  const [actionParamJson, setActionParamJson] = useState('{"field":"priority","value":"high"}');
  const [idleMinutes, setIdleMinutes] = useState('4320');

  const [selectedRuleForRuns, setSelectedRuleForRuns] = useState<AutomationRuleResponse | null>(
    null,
  );
  const [selectedRuleForTest, setSelectedRuleForTest] = useState<AutomationRuleResponse | null>(
    null,
  );
  const [testTicketId, setTestTicketId] = useState('');
  const [testResult, setTestResult] = useState<AutomationTestResponse | null>(null);

  const rulesQuery = useQuery({
    queryKey: ['settings', 'automation-rules'],
    queryFn: listAutomationRules,
  });

  const templatesQuery = useQuery({
    queryKey: ['settings', 'automation-templates'],
    queryFn: listAutomationTemplates,
  });

  const runsQuery = useQuery({
    queryKey: ['settings', 'automation-runs', selectedRuleForRuns?.id],
    queryFn: () => listAutomationRuns(selectedRuleForRuns!.id, 30),
    enabled: Boolean(selectedRuleForRuns),
  });

  const createMutation = useMutation({
    mutationFn: createAutomationRule,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['settings', 'automation-rules'] });
      setName('');
      setCondValue('');
      pushToast({ tone: 'success', title: 'Automation rule created' });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Create failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to create rule',
      });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (rule: AutomationRuleResponse) =>
      updateAutomationRule(rule.id, { is_active: !rule.is_active }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['settings', 'automation-rules'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteAutomationRule,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['settings', 'automation-rules'] });
      pushToast({ tone: 'info', title: 'Automation rule removed' });
    },
  });

  const testMutation = useMutation({
    mutationFn: () =>
      testAutomationRule(selectedRuleForTest!.id, { ticket_id: testTicketId.trim() }),
    onSuccess: (res) => {
      setTestResult(res);
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Dry run failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid ticket ID',
      });
    },
  });

  const handleEnableTemplate = (tpl: AutomationTemplateResponse) => {
    createMutation.mutate({
      name: tpl.name,
      description: tpl.description,
      trigger: tpl.trigger,
      conditions: tpl.conditions,
      actions: tpl.actions,
      position: 50,
      is_active: true,
      idle_minutes: tpl.idle_minutes,
    });
  };

  const handleCreateCustom = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    let parsedParams: Record<string, unknown> = {};
    try {
      parsedParams = JSON.parse(actionParamJson) as Record<string, unknown>;
    } catch {
      pushToast({ tone: 'danger', title: 'Action params must be valid JSON' });
      return;
    }

    createMutation.mutate({
      name: name.trim(),
      description: '',
      trigger,
      conditions: {
        match: 'all',
        items: condValue.trim()
          ? [{ field: condField, operator: condOp, value: condValue.trim() }]
          : [],
      },
      actions: [{ type: actionType, params: parsedParams, on_error: 'continue' }],
      position: 100,
      is_active: true,
      idle_minutes: trigger === 'ticket.idle' ? Number(idleMinutes) || 60 : null,
    });
  };

  const rules = rulesQuery.data ?? [];
  const templates = templatesQuery.data ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-2.5">
        <Zap className="h-5 w-5 text-[var(--color-accent)]" />
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-ink)]">Automation Rules</h1>
          <p className="text-sm text-[var(--color-ink-muted)]">
            Event-driven workflows with loop protection, dry-run testing, and ready-to-enable
            templates.
          </p>
        </div>
      </div>

      {/* Templates quick enable */}
      <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-[var(--color-accent)]" />
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Quick-Start Templates</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => (
            <div
              key={tpl.key}
              className="flex flex-col justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-ink)]">{tpl.name}</span>
                  <Badge tone="info">{tpl.trigger}</Badge>
                </div>
                <p className="mt-1 text-[11px] text-[var(--color-ink-muted)]">{tpl.description}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                isLoading={createMutation.isPending}
                onClick={() => handleEnableTemplate(tpl)}
              >
                Enable template
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Custom Rule Builder */}
      <form
        onSubmit={handleCreateCustom}
        className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
      >
        <h2 className="text-sm font-semibold text-[var(--color-ink)]">Create Custom Rule</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <Input
            label="Rule name"
            placeholder="e.g. Escalate VIP billing"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            label="Trigger"
            value={trigger}
            onValueChange={(v) => setTrigger(v as AutomationTrigger)}
            options={AUTOMATION_TRIGGERS.map((tr) => ({ value: tr, label: tr }))}
          />
          {trigger === 'ticket.idle' && (
            <Input
              label="Idle threshold (minutes)"
              type="number"
              min={1}
              value={idleMinutes}
              onChange={(e) => setIdleMinutes(e.target.value)}
            />
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <Input
            label="Condition field"
            value={condField}
            onChange={(e) => setCondField(e.target.value)}
          />
          <Select
            label="Operator"
            value={condOp}
            onValueChange={(v) => setCondOp(v as ConditionOperator)}
            options={CONDITION_OPERATORS.map((op) => ({ value: op, label: op }))}
          />
          <Input
            label="Value (leave blank for always match)"
            placeholder="refund|chargeback"
            value={condValue}
            onChange={(e) => setCondValue(e.target.value)}
          />
        </div>

        <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
          <Select
            label="Action type"
            value={actionType}
            onValueChange={(v) => setActionType(v as AutomationActionType)}
            options={AUTOMATION_ACTION_TYPES.map((t) => ({ value: t, label: t }))}
          />
          <Input
            label="Action params (JSON)"
            value={actionParamJson}
            onChange={(e) => setActionParamJson(e.target.value)}
          />
        </div>

        <div className="flex justify-end">
          <Button
            type="submit"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            isLoading={createMutation.isPending}
          >
            Create rule
          </Button>
        </div>
      </form>

      {/* Active Rules List */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--color-ink)]">
          Configured Rules ({rules.length})
        </h2>
        {rules.length === 0 ? (
          <EmptyState
            title="No automation rules yet"
            description="Enable a template above or create a custom workflow rule."
          />
        ) : (
          <div className="space-y-2.5">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--color-ink)]">
                      {rule.name}
                    </span>
                    <Badge tone="info">{rule.trigger}</Badge>
                    <Badge tone={rule.is_active ? 'success' : 'neutral'}>
                      {rule.is_active ? 'Active' : 'Paused'}
                    </Badge>
                    <span className="text-xs text-[var(--color-ink-muted)]">
                      {rule.run_count} runs
                    </span>
                  </div>
                  {rule.description && (
                    <p className="text-xs text-[var(--color-ink-muted)]">{rule.description}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setSelectedRuleForTest(rule);
                      setTestResult(null);
                    }}
                  >
                    Test
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<History className="h-3.5 w-3.5" />}
                    onClick={() => setSelectedRuleForRuns(rule)}
                  >
                    Runs
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => toggleMutation.mutate(rule)}>
                    {rule.is_active ? 'Pause' : 'Activate'}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => deleteMutation.mutate(rule.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Dry-run Test Dialog */}
      <Dialog
        open={Boolean(selectedRuleForTest)}
        onOpenChange={(open) => {
          if (!open) setSelectedRuleForTest(null);
        }}
        title={`Test rule: ${selectedRuleForTest?.name ?? ''}`}
      >
        <div className="space-y-3">
          <Input
            label="Ticket ID (24-hex ObjectId)"
            placeholder="6571a0ee..."
            value={testTicketId}
            onChange={(e) => setTestTicketId(e.target.value)}
          />
          <Button
            size="sm"
            isLoading={testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            Run dry test (no side effects)
          </Button>
          {testResult && (
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs">
              <p className="font-semibold text-[var(--color-ink)]">
                Match result:{' '}
                <Badge tone={testResult.matched ? 'success' : 'neutral'}>
                  {testResult.matched ? 'Matched' : 'Did not match'}
                </Badge>
              </p>
              {testResult.planned_actions.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-[var(--color-ink-secondary)]">
                  {testResult.planned_actions.map((a) => (
                    <li key={a.index}>
                      <code>{a.type}</code>: {a.summary} ({a.on_error})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Dialog>

      {/* Runs History Dialog */}
      <Dialog
        open={Boolean(selectedRuleForRuns)}
        onOpenChange={(open) => {
          if (!open) setSelectedRuleForRuns(null);
        }}
        title={`Run history: ${selectedRuleForRuns?.name ?? ''}`}
      >
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {(runsQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-[var(--color-ink-muted)]">No executions logged yet.</p>
          ) : (
            (runsQuery.data ?? []).map((run) => (
              <div
                key={run.id}
                className="rounded border border-[var(--color-border)] p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    tone={
                      run.status === 'success'
                        ? 'success'
                        : run.status === 'failed'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {run.status}
                  </Badge>
                  <span className="font-mono text-[11px] text-[var(--color-ink-muted)]">
                    depth {run.depth} · {run.duration_ms} ms
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-[var(--color-ink-secondary)]">
                  ticket: {run.ticket_id}
                </p>
              </div>
            ))
          )}
        </div>
      </Dialog>
    </div>
  );
}

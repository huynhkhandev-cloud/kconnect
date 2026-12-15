import type { AutomationRuleResponse, AutomationRunResponse } from '@kconnect/shared';
import type { AutomationRuleEntity, AutomationRunEntity } from '../domain/automation-rule.entity';

export function presentAutomationRule(rule: AutomationRuleEntity): AutomationRuleResponse {
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    trigger: rule.trigger,
    conditions: rule.conditions,
    actions: rule.actions,
    position: rule.position,
    is_active: rule.isActive,
    idle_minutes: rule.idleMinutes,
    run_count: rule.runCount,
    last_run_at: rule.lastRunAt ? rule.lastRunAt.toISOString() : null,
    created_at: rule.createdAt.toISOString(),
    updated_at: rule.updatedAt.toISOString(),
  };
}

export function presentAutomationRun(run: AutomationRunEntity): AutomationRunResponse {
  return {
    id: run.id,
    rule_id: run.ruleId,
    ticket_id: run.ticketId,
    trigger: run.trigger,
    status: run.status,
    actions_result: run.actionsResult,
    depth: run.depth,
    duration_ms: run.durationMs,
    created_at: run.createdAt.toISOString(),
  };
}

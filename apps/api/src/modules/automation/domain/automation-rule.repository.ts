import type { AutomationTrigger } from '@kconnect/shared';
import type {
  AutomationRuleEntity,
  AutomationRunEntity,
  CreateAutomationRuleRecordInput,
  CreateAutomationRunRecordInput,
  UpdateAutomationRuleRecordInput,
} from './automation-rule.entity';

export const AUTOMATION_RULE_REPOSITORY = Symbol('AUTOMATION_RULE_REPOSITORY');
export const AUTOMATION_RUN_REPOSITORY = Symbol('AUTOMATION_RUN_REPOSITORY');

export interface AutomationRuleRepository {
  create(input: CreateAutomationRuleRecordInput): Promise<AutomationRuleEntity>;
  findById(id: string): Promise<AutomationRuleEntity | null>;
  findAll(options?: {
    trigger?: AutomationTrigger;
    activeOnly?: boolean;
  }): Promise<AutomationRuleEntity[]>;
  update(id: string, patch: UpdateAutomationRuleRecordInput): Promise<AutomationRuleEntity | null>;
  recordExecutionStats(id: string, ranAt: Date): Promise<void>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}

export interface AutomationRunRepository {
  create(input: CreateAutomationRunRecordInput): Promise<AutomationRunEntity>;
  hasDedupeMatch(ruleId: string, ticketId: string, eventId: string): Promise<boolean>;
  countRunsForTicket(ticketId: string): Promise<number>;
  listByRule(ruleId: string, limit: number): Promise<AutomationRunEntity[]>;
  listByTicket(ticketId: string, limit: number): Promise<AutomationRunEntity[]>;
}

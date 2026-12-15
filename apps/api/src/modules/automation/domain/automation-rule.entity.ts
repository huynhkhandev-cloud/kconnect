import type {
  AutomationActionDto,
  AutomationActionResultDto,
  AutomationRunStatus,
  AutomationTrigger,
  ConditionGroupDto,
} from '@kconnect/shared';

export interface AutomationRuleEntity {
  id: string;
  name: string;
  description: string;
  trigger: AutomationTrigger;
  conditions: ConditionGroupDto;
  actions: AutomationActionDto[];
  position: number;
  isActive: boolean;
  idleMinutes: number | null;
  runCount: number;
  lastRunAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateAutomationRuleRecordInput {
  name: string;
  description: string;
  trigger: AutomationTrigger;
  conditions: ConditionGroupDto;
  actions: AutomationActionDto[];
  position: number;
  isActive: boolean;
  idleMinutes: number | null;
}

export interface UpdateAutomationRuleRecordInput {
  name?: string;
  description?: string;
  trigger?: AutomationTrigger;
  conditions?: ConditionGroupDto;
  actions?: AutomationActionDto[];
  position?: number;
  isActive?: boolean;
  idleMinutes?: number | null;
}

export interface AutomationRunEntity {
  id: string;
  ruleId: string;
  ticketId: string;
  trigger: AutomationTrigger;
  eventId: string | null;
  chainId: string | null;
  status: AutomationRunStatus;
  actionsResult: AutomationActionResultDto[];
  depth: number;
  durationMs: number;
  createdAt: Date;
}

export interface CreateAutomationRunRecordInput {
  ruleId: string;
  ticketId: string;
  trigger: AutomationTrigger;
  eventId: string | null;
  chainId: string | null;
  status: AutomationRunStatus;
  actionsResult: AutomationActionResultDto[];
  depth: number;
  durationMs: number;
}

import type { ConditionGroupDto, TicketPriority } from '@kconnect/shared';

export interface RoutingRuleTarget {
  teamId: string | null;
  assigneeId: string | null;
  priority: TicketPriority | null;
  categoryId: string | null;
  requiredSkills?: string[];
}

export interface RoutingRuleEntity {
  id: string;
  name: string;
  position: number;
  isActive: boolean;
  conditions: ConditionGroupDto;
  target: RoutingRuleTarget;
  stopOnMatch: boolean;
  createdAt: Date;
  updatedAt: Date;
}

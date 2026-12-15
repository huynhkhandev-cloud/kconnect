import type { ConditionGroupDto } from '@kconnect/shared';
import type { RoutingRuleEntity, RoutingRuleTarget } from './routing-rule.entity';

export const ROUTING_RULE_REPOSITORY = Symbol('ROUTING_RULE_REPOSITORY');

export interface CreateRoutingRuleData {
  name: string;
  position: number;
  isActive: boolean;
  conditions: ConditionGroupDto;
  target: RoutingRuleTarget;
  stopOnMatch: boolean;
}

export interface UpdateRoutingRuleData {
  name?: string;
  position?: number;
  isActive?: boolean;
  conditions?: ConditionGroupDto;
  target?: Partial<RoutingRuleTarget>;
  stopOnMatch?: boolean;
}

export interface RoutingRuleRepository {
  findAll(includeInactive?: boolean): Promise<RoutingRuleEntity[]>;
  findById(id: string): Promise<RoutingRuleEntity | null>;
  create(data: CreateRoutingRuleData): Promise<RoutingRuleEntity>;
  update(id: string, patch: UpdateRoutingRuleData): Promise<RoutingRuleEntity | null>;
  reorder(items: Array<{ id: string; position: number }>): Promise<void>;
  delete(id: string): Promise<boolean>;
}

import type { RoutingRuleResponse } from '@kconnect/shared';
import type { RoutingRuleEntity } from '../domain/routing-rule.entity';

export function presentRoutingRule(entity: RoutingRuleEntity): RoutingRuleResponse {
  return {
    id: entity.id,
    name: entity.name,
    position: entity.position,
    is_active: entity.isActive,
    conditions: entity.conditions,
    target: {
      team_id: entity.target.teamId,
      assignee_id: entity.target.assigneeId,
      priority: entity.target.priority,
      category_id: entity.target.categoryId,
      required_skills: entity.target.requiredSkills ?? [],
    },
    stop_on_match: entity.stopOnMatch,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

import type { SlaPolicyResponse } from '@kconnect/shared';
import type { SlaPolicyEntity } from '../domain/sla-policy.entity';

export function presentSlaPolicy(entity: SlaPolicyEntity): SlaPolicyResponse {
  return {
    id: entity.id,
    name: entity.name,
    is_default: entity.isDefault,
    is_active: entity.isActive,
    conditions: entity.conditions,
    targets: entity.targets,
    business_hours_only: entity.businessHoursOnly,
    business_hours_id: entity.businessHoursId,
    at_risk_threshold_percent: entity.atRiskThresholdPercent,
    pause_on_statuses: [...entity.pauseOnStatuses],
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

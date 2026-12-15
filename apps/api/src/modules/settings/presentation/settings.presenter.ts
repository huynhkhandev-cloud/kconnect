import type { BusinessHoursResponse, CannedResponseDto } from '@kconnect/shared';
import type { BusinessHoursEntity } from '../domain/business-hours.entity';
import type { CannedResponseEntity } from '../domain/canned-response.entity';

export function presentCannedResponse(entity: CannedResponseEntity): CannedResponseDto {
  return {
    id: entity.id,
    shortcut: entity.shortcut,
    title: entity.title,
    content: entity.content,
    scope: entity.scope,
    team_id: entity.teamId,
    owner_id: entity.ownerId,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentBusinessHours(entity: BusinessHoursEntity): BusinessHoursResponse {
  return {
    id: entity.id,
    name: entity.name,
    time_zone: entity.timeZone,
    weekly_schedule: entity.weeklySchedule,
    holidays: entity.holidays,
    is_default: entity.isDefault,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

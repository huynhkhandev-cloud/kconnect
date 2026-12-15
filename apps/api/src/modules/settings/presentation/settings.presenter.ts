import type {
  AppSettingResponse,
  BusinessHoursResponse,
  CannedResponseDto,
  CategoryResponse,
  CustomFieldDefinitionResponse,
  TagResponse,
} from '@kconnect/shared';
import type { AppSettingEntity } from '../domain/app-setting.entity';
import type { BusinessHoursEntity } from '../domain/business-hours.entity';
import type { CannedResponseEntity } from '../domain/canned-response.entity';
import type { CategoryEntity } from '../domain/category.entity';
import type { CustomFieldDefinitionEntity } from '../domain/custom-field.entity';
import type { TagEntity } from '../domain/tag.entity';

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

export function presentCategory(entity: CategoryEntity): CategoryResponse {
  return {
    id: entity.id,
    name: entity.name,
    slug: entity.slug,
    parent_id: entity.parentId,
    depth: entity.depth,
    default_team_id: entity.defaultTeamId,
    position: entity.position,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentTag(entity: TagEntity): TagResponse {
  return {
    id: entity.id,
    name: entity.name,
    slug: entity.slug,
    color: entity.color,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentCustomFieldDefinition(
  entity: CustomFieldDefinitionEntity,
): CustomFieldDefinitionResponse {
  return {
    id: entity.id,
    entity: entity.entity,
    key: entity.key,
    label: entity.label,
    type: entity.type,
    options: entity.options,
    is_required: entity.isRequired,
    is_required_on_resolve: entity.isRequiredOnResolve,
    position: entity.position,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentAppSetting(entity: AppSettingEntity): AppSettingResponse {
  return {
    key: entity.key,
    value: entity.value,
    updated_by: entity.updatedBy,
    updated_at: entity.updatedAt.toISOString(),
  };
}

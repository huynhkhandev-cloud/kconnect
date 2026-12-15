import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  validateCustomFieldValues,
  type CreateCustomFieldRequest,
  type CustomFieldEntityType,
  type ListCustomFieldsQuery,
  type UpdateCustomFieldRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { CustomFieldValidatorPort } from '../../../common/classification/custom-field-validator.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import type { CustomFieldDefinitionEntity } from '../domain/custom-field.entity';
import {
  CUSTOM_FIELD_REPOSITORY,
  type CustomFieldRepository,
} from '../domain/custom-field.repository';

@Injectable()
export class CustomFieldsService implements CustomFieldValidatorPort {
  constructor(
    @Inject(CUSTOM_FIELD_REPOSITORY)
    private readonly repo: CustomFieldRepository,
    private readonly events: EventEmitter2,
  ) {}

  async list(query?: ListCustomFieldsQuery): Promise<CustomFieldDefinitionEntity[]> {
    return this.repo.findAll({
      entity: query?.entity,
      includeInactive: query?.include_inactive ?? false,
    });
  }

  async getById(id: string): Promise<CustomFieldDefinitionEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'Custom field definition not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateCustomFieldRequest,
    auditCtx: HttpAuditContext,
  ): Promise<CustomFieldDefinitionEntity> {
    const existing = await this.repo.findByEntityAndKey(input.entity, input.key);
    if (existing) {
      throw new AppError(
        'duplicate_resource',
        `Custom field "${input.key}" already exists for ${input.entity}`,
      );
    }

    const created = await this.repo.create({
      entity: input.entity,
      key: input.key,
      label: input.label,
      type: input.type,
      options: input.options,
      isRequired: input.is_required,
      isRequiredOnResolve: input.is_required_on_resolve,
      position: input.position,
      isActive: input.is_active,
    });

    this.emitAudit(actor, 'custom_field.created', created.id, { after: { ...created } }, auditCtx);
    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateCustomFieldRequest,
    auditCtx: HttpAuditContext,
  ): Promise<CustomFieldDefinitionEntity> {
    const existing = await this.getById(id);

    if (
      (existing.type === 'select' || existing.type === 'multi_select') &&
      patch.options !== undefined &&
      patch.options.length === 0
    ) {
      throw new AppError(
        'validation_failed',
        'select and multi_select fields require at least one option',
        [{ field: 'options', issue: 'must contain at least one option' }],
      );
    }

    if (existing.entity === 'contact' && patch.is_required_on_resolve === true) {
      throw new AppError(
        'validation_failed',
        'is_required_on_resolve is only supported on ticket custom fields',
        [{ field: 'is_required_on_resolve', issue: 'not supported on contact fields' }],
      );
    }

    const updated = await this.repo.update(id, {
      label: patch.label,
      options: patch.options,
      isRequired: patch.is_required,
      isRequiredOnResolve: patch.is_required_on_resolve,
      position: patch.position,
      isActive: patch.is_active,
    });
    if (!updated) {
      throw new AppError('not_found', 'Custom field definition not found');
    }

    this.emitAudit(
      actor,
      'custom_field.updated',
      updated.id,
      { before: { ...existing }, after: { ...updated } },
      auditCtx,
    );
    return updated;
  }

  async remove(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getById(id);
    await this.repo.softDelete(id, new Date());
    this.emitAudit(actor, 'custom_field.deleted', id, { before: { ...existing } }, auditCtx);
    return { deleted: true };
  }

  async validateAndSanitize(input: {
    entity: CustomFieldEntityType;
    values: Record<string, unknown>;
    mode: 'create' | 'update' | 'resolve';
    touchedKeys?: readonly string[];
    stripUnknownKeys?: boolean;
  }): Promise<Record<string, unknown>> {
    const definitions = await this.repo.findAll({
      entity: input.entity,
      includeInactive: false,
    });

    const result = validateCustomFieldValues(
      definitions.map((def) => ({
        key: def.key,
        label: def.label,
        type: def.type,
        options: def.options,
        isRequired: def.isRequired,
        isRequiredOnResolve: def.isRequiredOnResolve,
        isActive: def.isActive,
      })),
      input.values,
      {
        mode: input.mode,
        touchedKeys: input.touchedKeys,
        stripUnknownKeys: input.stripUnknownKeys,
      },
    );

    if (!result.valid) {
      throw new AppError('validation_failed', 'Custom field validation failed', result.issues);
    }
    return result.sanitized;
  }

  private emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string,
    changes: { before?: Record<string, unknown>; after?: Record<string, unknown> },
    auditCtx: HttpAuditContext,
  ): void {
    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'custom_field',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}

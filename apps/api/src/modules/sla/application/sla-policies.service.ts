import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { CreateSlaPolicyRequest, UpdateSlaPolicyRequest } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { validateConditionGroupRegexes } from '../../../common/rules/condition-evaluator.util';
import { BUSINESS_HOURS_REPOSITORY, type BusinessHoursRepository } from '../../settings';
import type { SlaPolicyEntity } from '../domain/sla-policy.entity';
import { SLA_POLICY_REPOSITORY, type SlaPolicyRepository } from '../domain/sla-policy.repository';

@Injectable()
export class SlaPoliciesService {
  constructor(
    @Inject(SLA_POLICY_REPOSITORY)
    private readonly repo: SlaPolicyRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    private readonly events: EventEmitter2,
  ) {}

  async list(includeInactive = true): Promise<SlaPolicyEntity[]> {
    return this.repo.findAll(includeInactive);
  }

  async getById(id: string): Promise<SlaPolicyEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'SLA policy not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateSlaPolicyRequest,
    auditCtx: HttpAuditContext,
  ): Promise<SlaPolicyEntity> {
    if (input.conditions) {
      const issues = validateConditionGroupRegexes(input.conditions);
      if (issues.length > 0) {
        throw new AppError('validation_failed', 'Unsafe regex in SLA policy conditions', issues);
      }
    }

    if (input.business_hours_id) {
      const bh = await this.businessHoursRepo.findById(input.business_hours_id);
      if (!bh) {
        throw new AppError('not_found', 'Business hours schedule not found');
      }
    }

    const created = await this.repo.create({
      name: input.name,
      isDefault: input.is_default,
      isActive: input.is_active,
      conditions: input.conditions,
      targets: input.targets,
      businessHoursOnly: input.business_hours_only,
      businessHoursId: input.business_hours_id,
      atRiskThresholdPercent: input.at_risk_threshold_percent,
      pauseOnStatuses: input.pause_on_statuses,
    });

    if (created.isDefault) {
      await this.repo.clearDefaultExcept(created.id);
    }

    this.emitAudit(actor, 'sla_policy.created', created.id, { after: { ...created } }, auditCtx);
    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateSlaPolicyRequest,
    auditCtx: HttpAuditContext,
  ): Promise<SlaPolicyEntity> {
    const existing = await this.getById(id);

    if (patch.conditions) {
      const issues = validateConditionGroupRegexes(patch.conditions);
      if (issues.length > 0) {
        throw new AppError('validation_failed', 'Unsafe regex in SLA policy conditions', issues);
      }
    }

    if (patch.business_hours_id) {
      const bh = await this.businessHoursRepo.findById(patch.business_hours_id);
      if (!bh) {
        throw new AppError('not_found', 'Business hours schedule not found');
      }
    }

    const updated = await this.repo.update(id, {
      name: patch.name,
      isDefault: patch.is_default,
      isActive: patch.is_active,
      conditions: patch.conditions,
      targets: patch.targets,
      businessHoursOnly: patch.business_hours_only,
      businessHoursId: patch.business_hours_id,
      atRiskThresholdPercent: patch.at_risk_threshold_percent,
      pauseOnStatuses: patch.pause_on_statuses,
    });
    if (!updated) {
      throw new AppError('not_found', 'SLA policy not found');
    }

    if (updated.isDefault) {
      await this.repo.clearDefaultExcept(updated.id);
    }

    this.emitAudit(
      actor,
      'sla_policy.updated',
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
    await this.repo.delete(id);
    this.emitAudit(actor, 'sla_policy.deleted', id, { before: { ...existing } }, auditCtx);
    return { deleted: true };
  }

  private emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string | null,
    changes: { before?: Record<string, unknown>; after?: Record<string, unknown> },
    auditCtx: HttpAuditContext,
  ): void {
    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'sla_policy',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}

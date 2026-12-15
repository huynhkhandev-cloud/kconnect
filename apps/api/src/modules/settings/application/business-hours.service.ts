import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { CreateBusinessHoursRequest, UpdateBusinessHoursRequest } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import type { BusinessHoursEntity } from '../domain/business-hours.entity';
import {
  BUSINESS_HOURS_REPOSITORY,
  type BusinessHoursRepository,
} from '../domain/business-hours.repository';

@Injectable()
export class BusinessHoursService {
  constructor(
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly repo: BusinessHoursRepository,
    private readonly events: EventEmitter2,
  ) {}

  async listAll(): Promise<BusinessHoursEntity[]> {
    return this.repo.listAll();
  }

  async getById(id: string): Promise<BusinessHoursEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'Business hours schedule not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateBusinessHoursRequest,
    ctx: Partial<HttpAuditContext> = {},
  ): Promise<BusinessHoursEntity> {
    const created = await this.repo.create({
      name: input.name,
      timeZone: input.time_zone,
      weeklySchedule: input.weekly_schedule,
      holidays: input.holidays,
      isDefault: input.is_default,
    });

    if (created.isDefault) {
      await this.repo.clearDefaultExcept(created.id);
    }

    await this.events.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'business_hours.created',
      entityType: 'business_hours',
      entityId: created.id,
      changes: { before: null, after: { name: created.name, time_zone: created.timeZone } },
      ...ctx,
    } satisfies AuditRecordEvent);

    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateBusinessHoursRequest,
    ctx: Partial<HttpAuditContext> = {},
  ): Promise<BusinessHoursEntity> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Business hours schedule not found');
    }

    const updated = await this.repo.update(id, {
      name: input.name,
      timeZone: input.time_zone,
      weeklySchedule: input.weekly_schedule,
      holidays: input.holidays,
      isDefault: input.is_default,
    });
    if (!updated) {
      throw new AppError('not_found', 'Business hours schedule not found');
    }

    if (updated.isDefault) {
      await this.repo.clearDefaultExcept(updated.id);
    }

    await this.events.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'business_hours.updated',
      entityType: 'business_hours',
      entityId: updated.id,
      changes: {
        before: {
          name: existing.name,
          time_zone: existing.timeZone,
          is_default: existing.isDefault,
        },
        after: { name: updated.name, time_zone: updated.timeZone, is_default: updated.isDefault },
      },
      ...ctx,
    } satisfies AuditRecordEvent);

    return updated;
  }

  async remove(
    actor: AuthenticatedUser,
    id: string,
    ctx: Partial<HttpAuditContext> = {},
  ): Promise<{ deleted: true }> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError('not_found', 'Business hours schedule not found');
    }

    await this.repo.delete(id);

    await this.events.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'business_hours.deleted',
      entityType: 'business_hours',
      entityId: id,
      changes: { before: { name: existing.name }, after: null },
      ...ctx,
    } satisfies AuditRecordEvent);

    return { deleted: true };
  }
}

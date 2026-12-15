import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { objectIdSchema } from '@kconnect/shared';
import { z } from 'zod';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import type { AppSettingEntity } from '../domain/app-setting.entity';
import {
  APP_SETTINGS_REPOSITORY,
  type AppSettingsRepository,
} from '../domain/app-setting.repository';

const SETTING_VALIDATORS: Record<string, z.ZodType> = {
  'routing.default_team_id': objectIdSchema.nullable(),
  'automation.max_runs_per_ticket': z.number().int().min(1).max(100),
  'retention.tickets_months': z.number().int().min(1).max(120),
  'retention.anonymous_contacts_days': z.number().int().min(7).max(3650),
  'retention.notifications_days': z.number().int().min(7).max(3650),
  'retention.automation_runs_days': z.number().int().min(7).max(3650),
  'privacy.dpo_contact_email': z.string().trim().email().max(254).nullable(),
  'ai.classifier_provider': z.enum(['keyword', 'llm']),
  'ai.classifier_mode': z.enum(['suggest_only', 'auto_apply']),
  'ai.auto_apply_threshold': z.number().min(0.5).max(1),
  'security.require_2fa_for_admins': z.boolean(),
};

@Injectable()
export class AppSettingsService {
  constructor(
    @Inject(APP_SETTINGS_REPOSITORY)
    private readonly repo: AppSettingsRepository,
    private readonly events: EventEmitter2,
  ) {}

  async listAll(): Promise<AppSettingEntity[]> {
    return this.repo.findAll();
  }

  async getValue<T>(key: string, fallback: T): Promise<T> {
    const entry = await this.repo.findByKey(key);
    return entry ? (entry.value as T) : fallback;
  }

  async getDefaultRoutingTeamId(): Promise<string | null> {
    return this.getValue<string | null>('routing.default_team_id', null);
  }

  async isAdmin2faRequired(): Promise<boolean> {
    return this.getValue<boolean>('security.require_2fa_for_admins', false);
  }

  async upsert(
    actor: AuthenticatedUser,
    key: string,
    rawValue: unknown,
    auditCtx: HttpAuditContext,
  ): Promise<AppSettingEntity> {
    const schema = SETTING_VALIDATORS[key];
    if (!schema) {
      throw new AppError('validation_failed', `Unknown application setting key "${key}"`, [
        { field: 'key', issue: 'unsupported setting key' },
      ]);
    }
    const parsed = schema.safeParse(rawValue);
    if (!parsed.success) {
      throw new AppError(
        'validation_failed',
        `Invalid value for setting "${key}"`,
        parsed.error.issues.map((issue) => ({
          field: ['value', ...issue.path].join('.'),
          issue: issue.message,
        })),
      );
    }

    const before = await this.repo.findByKey(key);
    const updated = await this.repo.upsert(key, parsed.data, actor.id);

    const event: AuditRecordEvent = {
      actorType: 'user',
      actorId: actor.id,
      action: 'app_setting.updated',
      entityType: 'app_setting',
      entityId: updated.id,
      changes: {
        before: before ? { key, value: before.value } : null,
        after: { key, value: updated.value },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);

    return updated;
  }
}

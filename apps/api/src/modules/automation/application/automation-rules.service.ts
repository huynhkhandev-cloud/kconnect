import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  AutomationActionDto,
  AutomationTemplateResponse,
  AutomationTestResponse,
  AutomationTrigger,
  CreateAutomationRuleRequest,
  TestAutomationRuleRequest,
  UpdateAutomationRuleRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import {
  defaultConditionEvaluator,
  validateConditionGroupRegexes,
  type RuleEvaluationContext,
} from '../../../common/rules/condition-evaluator.util';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { BUSINESS_HOURS_REPOSITORY, isOpenAt, type BusinessHoursRepository } from '../../settings';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import type { AutomationRuleEntity, AutomationRunEntity } from '../domain/automation-rule.entity';
import {
  AUTOMATION_RULE_REPOSITORY,
  AUTOMATION_RUN_REPOSITORY,
  type AutomationRuleRepository,
  type AutomationRunRepository,
} from '../domain/automation-rule.repository';
import { AUTOMATION_RULE_TEMPLATES } from '../domain/automation-templates.constants';
import { ActionExecutorsService } from './action-executors.service';

@Injectable()
export class AutomationRulesService {
  private readonly triggerCache = new Map<string, AutomationRuleEntity[]>();

  constructor(
    @Inject(AUTOMATION_RULE_REPOSITORY)
    private readonly ruleRepo: AutomationRuleRepository,
    @Inject(AUTOMATION_RUN_REPOSITORY)
    private readonly runRepo: AutomationRunRepository,
    private readonly executors: ActionExecutorsService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    private readonly events: EventEmitter2,
  ) {}

  invalidateCache(): void {
    this.triggerCache.clear();
  }

  async getActiveRulesForTrigger(trigger: AutomationTrigger): Promise<AutomationRuleEntity[]> {
    const key = (TenantContext.get()?.workspaceId ?? 'legacy') + ':' + trigger;
    const cached = this.triggerCache.get(key);
    if (cached) {
      return cached;
    }
    const loaded = await this.ruleRepo.findAll({ trigger, activeOnly: true });
    this.triggerCache.set(key, loaded);
    return loaded;
  }

  listTemplates(): AutomationTemplateResponse[] {
    return [...AUTOMATION_RULE_TEMPLATES];
  }

  async listRules(trigger?: AutomationTrigger): Promise<AutomationRuleEntity[]> {
    return this.ruleRepo.findAll({ trigger });
  }

  async getRuleById(id: string): Promise<AutomationRuleEntity> {
    const rule = await this.ruleRepo.findById(id);
    if (!rule) {
      throw new AppError('not_found', 'Automation rule not found');
    }
    return rule;
  }

  async createRule(
    actor: AuthenticatedUser,
    input: CreateAutomationRuleRequest,
    auditCtx: HttpAuditContext,
  ): Promise<AutomationRuleEntity> {
    this.validateRuleInputs(input.conditions, input.actions);

    const created = await this.ruleRepo.create({
      name: input.name,
      description: input.description,
      trigger: input.trigger,
      conditions: input.conditions,
      actions: input.actions,
      position: input.position,
      isActive: input.is_active,
      idleMinutes: input.trigger === 'ticket.idle' ? (input.idle_minutes ?? 60) : null,
    });
    this.invalidateCache();

    await this.emitAudit(actor, 'automation_rule.created', created.id, auditCtx, {
      after: { name: created.name, trigger: created.trigger, is_active: created.isActive },
    });

    return created;
  }

  async updateRule(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateAutomationRuleRequest,
    auditCtx: HttpAuditContext,
  ): Promise<AutomationRuleEntity> {
    const existing = await this.getRuleById(id);
    this.validateRuleInputs(
      patch.conditions ?? existing.conditions,
      patch.actions ?? existing.actions,
    );

    const nextTrigger = patch.trigger ?? existing.trigger;
    const updated = await this.ruleRepo.update(id, {
      name: patch.name,
      description: patch.description,
      trigger: patch.trigger,
      conditions: patch.conditions,
      actions: patch.actions,
      position: patch.position,
      isActive: patch.is_active,
      idleMinutes:
        nextTrigger === 'ticket.idle'
          ? patch.idle_minutes !== undefined
            ? patch.idle_minutes
            : (existing.idleMinutes ?? 60)
          : null,
    });
    if (!updated) {
      throw new AppError('not_found', 'Automation rule not found');
    }
    this.invalidateCache();

    await this.emitAudit(actor, 'automation_rule.updated', updated.id, auditCtx, {
      before: { name: existing.name, trigger: existing.trigger, is_active: existing.isActive },
      after: { name: updated.name, trigger: updated.trigger, is_active: updated.isActive },
    });

    return updated;
  }

  async deleteRule(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getRuleById(id);
    const deleted = await this.ruleRepo.softDelete(id, new Date());
    if (!deleted) {
      throw new AppError('not_found', 'Automation rule not found');
    }
    this.invalidateCache();

    await this.emitAudit(actor, 'automation_rule.deleted', existing.id, auditCtx, {
      before: { name: existing.name, trigger: existing.trigger },
    });

    return { deleted: true };
  }

  async listRuns(ruleId: string, limit: number): Promise<AutomationRunEntity[]> {
    await this.getRuleById(ruleId);
    return this.runRepo.listByRule(ruleId, limit);
  }

  /**
   * Side-effect-free dry run evaluating a single rule against an existing ticket.
   */
  async testRule(
    ruleId: string,
    input: TestAutomationRuleRequest,
  ): Promise<AutomationTestResponse> {
    const rule = await this.getRuleById(ruleId);
    const ticket = await this.ticketRepo.findById(input.ticket_id);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    const [channel, contact] = await Promise.all([
      this.channelRepo.findById(ticket.channelId),
      this.contactRepo.findById(ticket.contactId),
    ]);

    const now = new Date();
    const bh = channel?.businessHoursId
      ? await this.businessHoursRepo.findById(channel.businessHoursId)
      : await this.businessHoursRepo.findDefault();
    const isWithinBh = bh
      ? isOpenAt(now, {
          timeZone: bh.timeZone,
          weeklySchedule: bh.weeklySchedule,
          holidays: bh.holidays,
        })
      : true;

    const ctx: RuleEvaluationContext = {
      channel: { id: ticket.channelId, type: ticket.channelType },
      ticket: {
        priority: ticket.priority,
        category_id: ticket.categoryId,
        tag_ids: ticket.tagIds,
        subject: ticket.subject,
        status: ticket.status,
        custom_fields: ticket.customFields,
        language: ticket.sourceMeta.language,
      },
      message: {
        content: ticket.lastMessagePreview,
        has_attachments: false,
      },
      source: {
        page_url: ticket.sourceMeta.pageUrl,
        referrer: ticket.sourceMeta.referrer,
        country: ticket.sourceMeta.country,
        device_type: ticket.sourceMeta.deviceType,
      },
      contact: {
        email: contact?.email ?? null,
        is_identity_verified: contact?.isIdentityVerified ?? false,
        tag_ids: contact?.tagIds ?? [],
        custom_fields: contact?.customFields ?? {},
        ticket_count: contact?.ticketCount ?? 1,
      },
      time: {
        is_within_business_hours: isWithinBh,
      },
      ...(input.event
        ? { event: { from: input.event.from ?? null, to: input.event.to ?? null } }
        : {}),
    };

    const matched = defaultConditionEvaluator.evaluateGroup(rule.conditions, ctx);
    const plannedActions = matched
      ? rule.actions.map((action, index) => {
          const executor = this.executors.registry.get(action.type);
          const parsed = executor ? executor.paramsSchema.safeParse(action.params) : null;
          const summary =
            executor && parsed?.success ? executor.describe(parsed.data) : `${action.type}`;
          return {
            index,
            type: action.type,
            summary,
            on_error: action.on_error,
          };
        })
      : [];

    return {
      rule_id: rule.id,
      ticket_id: ticket.id,
      matched,
      planned_actions: plannedActions,
    };
  }

  private validateRuleInputs(
    conditions: CreateAutomationRuleRequest['conditions'],
    actions: AutomationActionDto[],
  ): void {
    const regexIssues = validateConditionGroupRegexes(conditions);
    if (regexIssues.length > 0) {
      throw new AppError(
        'validation_failed',
        'Condition contains an unsafe or invalid regular expression',
        regexIssues,
      );
    }

    const actionIssues: Array<{ field: string; issue: string }> = [];
    actions.forEach((action, index) => {
      const executor = this.executors.registry.get(action.type);
      if (!executor) {
        actionIssues.push({
          field: `actions.${index}.type`,
          issue: `unsupported action type "${action.type}"`,
        });
        return;
      }
      const parsed = executor.paramsSchema.safeParse(action.params);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          actionIssues.push({
            field: [`actions.${index}.params`, ...issue.path].join('.'),
            issue: issue.message,
          });
        }
      }
    });

    if (actionIssues.length > 0) {
      throw new AppError('validation_failed', 'Invalid automation action parameters', actionIssues);
    }
  }

  private async emitAudit(
    actor: AuthenticatedUser,
    action: string,
    entityId: string,
    auditCtx: HttpAuditContext,
    changes?: AuditRecordEvent['changes'],
  ): Promise<void> {
    await this.events.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action,
      entityType: 'automation_rule',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    } satisfies AuditRecordEvent);
  }
}

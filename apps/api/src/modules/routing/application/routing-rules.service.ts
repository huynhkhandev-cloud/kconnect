import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  CreateRoutingRuleRequest,
  ReorderRoutingRulesRequest,
  SimulateRoutingRequest,
  SimulateRoutingResponse,
  UpdateRoutingRuleRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import {
  validateConditionGroupRegexes,
  type RuleEvaluationContext,
} from '../../../common/rules/condition-evaluator.util';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  AppSettingsService,
  BUSINESS_HOURS_REPOSITORY,
  CATEGORY_REPOSITORY,
  isOpenAt,
  type BusinessHoursRepository,
  type CategoryRepository,
} from '../../settings';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import type { RoutingRuleEntity } from '../domain/routing-rule.entity';
import {
  ROUTING_RULE_REPOSITORY,
  type RoutingRuleRepository,
} from '../domain/routing-rule.repository';
import { evaluateTeamSelection, type TeamSelectionDecision } from '../domain/team-selection.util';
import { AssignmentStrategiesService } from './assignment-strategies.service';

@Injectable()
export class RoutingRulesService {
  constructor(
    @Inject(ROUTING_RULE_REPOSITORY)
    private readonly repo: RoutingRuleRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(CATEGORY_REPOSITORY)
    private readonly categoryRepo: CategoryRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    private readonly appSettings: AppSettingsService,
    private readonly strategies: AssignmentStrategiesService,
    private readonly events: EventEmitter2,
  ) {}

  async list(includeInactive = true): Promise<RoutingRuleEntity[]> {
    return this.repo.findAll(includeInactive);
  }

  async getById(id: string): Promise<RoutingRuleEntity> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppError('not_found', 'Routing rule not found');
    }
    return found;
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateRoutingRuleRequest,
    auditCtx: HttpAuditContext,
  ): Promise<RoutingRuleEntity> {
    const regexIssues = validateConditionGroupRegexes(input.conditions);
    if (regexIssues.length > 0) {
      throw new AppError(
        'validation_failed',
        'Unsafe or invalid regex in routing rule',
        regexIssues,
      );
    }

    if (input.target.team_id) {
      const team = await this.teamRepo.findById(input.target.team_id);
      if (!team) {
        throw new AppError('team_not_found', 'Target team not found');
      }
    }

    const created = await this.repo.create({
      name: input.name,
      position: input.position,
      isActive: input.is_active,
      conditions: input.conditions,
      target: {
        teamId: input.target.team_id ?? null,
        assigneeId: input.target.assignee_id ?? null,
        priority: input.target.priority ?? null,
        categoryId: input.target.category_id ?? null,
        requiredSkills: input.target.required_skills ?? [],
      },
      stopOnMatch: input.stop_on_match,
    });

    this.emitAudit(actor, 'routing_rule.created', created.id, { after: { ...created } }, auditCtx);
    return created;
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateRoutingRuleRequest,
    auditCtx: HttpAuditContext,
  ): Promise<RoutingRuleEntity> {
    const existing = await this.getById(id);

    if (patch.conditions) {
      const regexIssues = validateConditionGroupRegexes(patch.conditions);
      if (regexIssues.length > 0) {
        throw new AppError(
          'validation_failed',
          'Unsafe or invalid regex in routing rule',
          regexIssues,
        );
      }
    }

    if (patch.target?.team_id) {
      const team = await this.teamRepo.findById(patch.target.team_id);
      if (!team) {
        throw new AppError('team_not_found', 'Target team not found');
      }
    }

    const updated = await this.repo.update(id, {
      name: patch.name,
      position: patch.position,
      isActive: patch.is_active,
      conditions: patch.conditions,
      stopOnMatch: patch.stop_on_match,
      target: patch.target
        ? {
            ...(patch.target.team_id !== undefined ? { teamId: patch.target.team_id } : {}),
            ...(patch.target.assignee_id !== undefined
              ? { assigneeId: patch.target.assignee_id }
              : {}),
            ...(patch.target.priority !== undefined ? { priority: patch.target.priority } : {}),
            ...(patch.target.category_id !== undefined
              ? { categoryId: patch.target.category_id }
              : {}),
            ...(patch.target.required_skills !== undefined
              ? { requiredSkills: patch.target.required_skills }
              : {}),
          }
        : undefined,
    });
    if (!updated) {
      throw new AppError('not_found', 'Routing rule not found');
    }

    this.emitAudit(
      actor,
      'routing_rule.updated',
      updated.id,
      { before: { ...existing }, after: { ...updated } },
      auditCtx,
    );
    return updated;
  }

  async reorder(
    actor: AuthenticatedUser,
    input: ReorderRoutingRulesRequest,
    auditCtx: HttpAuditContext,
  ): Promise<RoutingRuleEntity[]> {
    await this.repo.reorder(input.items);
    this.emitAudit(
      actor,
      'routing_rule.reordered',
      null,
      { after: { count: input.items.length } },
      auditCtx,
    );
    return this.repo.findAll(true);
  }

  async remove(
    actor: AuthenticatedUser,
    id: string,
    auditCtx: HttpAuditContext,
  ): Promise<{ deleted: true }> {
    const existing = await this.getById(id);
    await this.repo.delete(id);
    this.emitAudit(actor, 'routing_rule.deleted', id, { before: { ...existing } }, auditCtx);
    return { deleted: true };
  }

  async selectTeam(input: {
    explicitTeamId: string | null;
    channelDefaultTeamId: string | null;
    context: RuleEvaluationContext;
  }): Promise<TeamSelectionDecision> {
    const [rules, categories, globalDefaultTeamId] = await Promise.all([
      this.repo.findAll(false),
      this.categoryRepo.findAll(false),
      this.appSettings.getDefaultRoutingTeamId(),
    ]);
    const categoryTeamMap = new Map(categories.map((c) => [c.id, c.defaultTeamId]));

    return evaluateTeamSelection({
      explicitTeamId: input.explicitTeamId,
      rules,
      context: input.context,
      categoryDefaultTeamLookup: (catId) => categoryTeamMap.get(catId) ?? null,
      channelDefaultTeamId: input.channelDefaultTeamId,
      globalDefaultTeamId,
    });
  }

  /**
   * Dry-run simulation (T2.2.4): ZERO database writes or side effects.
   */
  async simulate(input: SimulateRoutingRequest): Promise<SimulateRoutingResponse> {
    const now = new Date();
    const channel = input.channel_id ? await this.channelRepo.findById(input.channel_id) : null;
    const contact = input.contact?.id ? await this.contactRepo.findById(input.contact.id) : null;

    let isWithinBh = input.time?.is_within_business_hours;
    if (isWithinBh === undefined) {
      const bh = channel?.businessHoursId
        ? await this.businessHoursRepo.findById(channel.businessHoursId)
        : await this.businessHoursRepo.findDefault();
      isWithinBh = bh
        ? isOpenAt(now, {
            timeZone: bh.timeZone,
            weeklySchedule: bh.weeklySchedule,
            holidays: bh.holidays,
          })
        : true;
    }

    const context: RuleEvaluationContext = {
      channel: {
        id: channel?.id ?? input.channel_id ?? null,
        type: channel?.type ?? input.channel_type ?? 'web_chat',
      },
      ticket: {
        priority: input.ticket?.priority ?? 'normal',
        category_id: input.ticket?.category_id ?? null,
        tag_ids: input.ticket?.tag_ids ?? [],
        subject: input.ticket?.subject ?? '',
        status: input.ticket?.status ?? 'new',
        custom_fields: input.ticket?.custom_fields ?? {},
        language: input.ticket?.language ?? null,
      },
      message: {
        content: input.message?.content ?? '',
        has_attachments: input.message?.has_attachments ?? false,
      },
      source: {
        page_url: input.source?.page_url ?? null,
        referrer: input.source?.referrer ?? null,
        country: input.source?.country ?? null,
        device_type: input.source?.device_type ?? null,
      },
      contact: {
        email: input.contact?.email ?? contact?.email ?? null,
        is_identity_verified:
          input.contact?.is_identity_verified ?? contact?.isIdentityVerified ?? false,
        tag_ids: input.contact?.tag_ids ?? contact?.tagIds ?? [],
        custom_fields: input.contact?.custom_fields ?? contact?.customFields ?? {},
        ticket_count: input.contact?.ticket_count ?? contact?.ticketCount ?? 0,
      },
      time: {
        is_within_business_hours: isWithinBh,
        weekday: input.time?.weekday ?? now.getUTCDay(),
        hour: input.time?.hour ?? now.getUTCHours(),
      },
    };

    const decision = await this.selectTeam({
      explicitTeamId: input.explicit_team_id ?? null,
      channelDefaultTeamId: channel?.defaultTeamId ?? null,
      context,
    });

    if (!decision.selectedTeamId) {
      return {
        matched_rules: decision.matchedRules.map((m) => ({
          rule_id: m.ruleId,
          rule_name: m.ruleName,
          stop_on_match: m.stopOnMatch,
        })),
        winning_rule_id: decision.winningRuleId,
        selected_team_id: null,
        selection_source: decision.selectionSource,
        suggested_priority: decision.priorityOverride,
        suggested_category_id: decision.categoryIdOverride,
        suggested_assignee_id: null,
        assignment_strategy: null,
        assignment_reason: 'no_team_selected',
        candidate_agent_ids: [],
      };
    }

    const team = await this.teamRepo.findById(decision.selectedTeamId);
    if (!team) {
      return {
        matched_rules: decision.matchedRules.map((m) => ({
          rule_id: m.ruleId,
          rule_name: m.ruleName,
          stop_on_match: m.stopOnMatch,
        })),
        winning_rule_id: decision.winningRuleId,
        selected_team_id: decision.selectedTeamId,
        selection_source: decision.selectionSource,
        suggested_priority: decision.priorityOverride,
        suggested_category_id: decision.categoryIdOverride,
        suggested_assignee_id: null,
        assignment_strategy: null,
        assignment_reason: 'team_not_found',
        candidate_agent_ids: [],
      };
    }

    const effectiveCategoryId = decision.categoryIdOverride ?? input.ticket?.category_id ?? null;
    const category = effectiveCategoryId
      ? await this.categoryRepo.findById(effectiveCategoryId)
      : null;
    const requiredSkills = Array.from(
      new Set([...decision.requiredSkills, ...(category ? [category.slug] : [])]),
    );

    const preview = await this.strategies.previewAgentForTeam({
      team,
      preferredAssigneeId: decision.preferredAssigneeId,
      lastAgentId: input.contact?.last_agent_id ?? contact?.lastAgentId ?? null,
      requiredSkills,
      requiredLanguage: input.ticket?.language ?? contact?.locale ?? null,
      now,
    });

    return {
      matched_rules: decision.matchedRules.map((m) => ({
        rule_id: m.ruleId,
        rule_name: m.ruleName,
        stop_on_match: m.stopOnMatch,
      })),
      winning_rule_id: decision.winningRuleId,
      selected_team_id: decision.selectedTeamId,
      selection_source: decision.selectionSource,
      suggested_priority: decision.priorityOverride,
      suggested_category_id: decision.categoryIdOverride,
      suggested_assignee_id: preview.assigneeId,
      assignment_strategy: preview.strategy,
      assignment_reason: preview.reason,
      candidate_agent_ids: preview.candidateAgentIds,
    };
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
      entityType: 'routing_rule',
      entityId,
      changes,
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    };
    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}

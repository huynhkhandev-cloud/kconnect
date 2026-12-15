import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type {
  AutomationActionResultDto,
  AutomationRunStatus,
  AutomationTrigger,
} from '@kconnect/shared';
import {
  DOMAIN_EVENTS,
  MAX_AUTOMATION_DEPTH,
  type MessageCreatedEvent,
  type SlaStatusTransitionEvent,
  type TicketAssignedEvent,
  type TicketCreatedEvent,
  type TicketIdleEvent,
  type TicketPriorityChangedEvent,
  type TicketStatusChangedEvent,
} from '../../../common/events/domain-events.constants';
import {
  defaultConditionEvaluator,
  type RuleEvaluationContext,
} from '../../../common/rules/condition-evaluator.util';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  AppSettingsService,
  BUSINESS_HOURS_REPOSITORY,
  isOpenAt,
  type BusinessHoursRepository,
} from '../../settings';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import type { AutomationRuleEntity } from '../domain/automation-rule.entity';
import {
  AUTOMATION_RULE_REPOSITORY,
  AUTOMATION_RUN_REPOSITORY,
  type AutomationRuleRepository,
  type AutomationRunRepository,
} from '../domain/automation-rule.repository';
import { ActionExecutorsService } from './action-executors.service';
import { AutomationRulesService } from './automation-rules.service';

export interface TriggerDispatchInput {
  trigger: AutomationTrigger;
  ticketId: string;
  eventId: string;
  depth: number;
  chainId: string;
  messageContent?: string;
  hasAttachments?: boolean;
  eventFrom?: string | null;
  eventTo?: string | null;
  now?: Date;
}

@Injectable()
export class AutomationEngineService {
  private readonly logger = new Logger(AutomationEngineService.name);

  constructor(
    private readonly rulesService: AutomationRulesService,
    private readonly executors: ActionExecutorsService,
    @Inject(AUTOMATION_RULE_REPOSITORY)
    private readonly ruleRepo: AutomationRuleRepository,
    @Inject(AUTOMATION_RUN_REPOSITORY)
    private readonly runRepo: AutomationRunRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    private readonly appSettings: AppSettingsService,
  ) {}

  @OnEvent(DOMAIN_EVENTS.TICKET_CREATED)
  async handleTicketCreated(event: TicketCreatedEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'ticket.created',
      ticketId: event.ticketId,
      eventId: event.eventId ?? `ticket.created:${event.ticketId}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      messageContent: event.firstMessageContent,
      hasAttachments: event.hasAttachments,
    });
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleMessageCreated(event: MessageCreatedEvent): Promise<void> {
    // docs/08-routing-sla-automation.md §10: customer messages only
    if (event.senderType !== 'contact' || event.isInternal) {
      return;
    }
    await this.dispatchTrigger({
      trigger: 'ticket.message_received',
      ticketId: event.ticketId,
      eventId: event.eventId ?? `message:${event.messageId}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      messageContent: event.content,
      hasAttachments: event.attachmentIds.length > 0,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  async handleStatusChanged(event: TicketStatusChangedEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'ticket.status_changed',
      ticketId: event.ticketId,
      eventId:
        event.eventId ?? `status:${event.ticketId}:${event.from}->${event.to}:${randomUUID()}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      eventFrom: event.from,
      eventTo: event.to,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_PRIORITY_CHANGED)
  async handlePriorityChanged(event: TicketPriorityChangedEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'ticket.priority_changed',
      ticketId: event.ticketId,
      eventId:
        event.eventId ?? `priority:${event.ticketId}:${event.from}->${event.to}:${randomUUID()}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      eventFrom: event.from,
      eventTo: event.to,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_ASSIGNED)
  async handleAssigned(event: TicketAssignedEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'ticket.assigned',
      ticketId: event.ticketId,
      eventId:
        event.eventId ??
        `assigned:${event.ticketId}:${event.previousAssigneeId ?? 'none'}->${event.assigneeId ?? 'none'}:${randomUUID()}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      eventFrom: event.previousAssigneeId,
      eventTo: event.assigneeId,
    });
  }

  @OnEvent(DOMAIN_EVENTS.SLA_AT_RISK)
  async handleSlaAtRisk(event: SlaStatusTransitionEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'sla.at_risk',
      ticketId: event.ticketId,
      eventId: event.eventId ?? `sla.at_risk:${event.ticketId}:${event.target}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      eventTo: event.status,
    });
  }

  @OnEvent(DOMAIN_EVENTS.SLA_BREACHED)
  async handleSlaBreached(event: SlaStatusTransitionEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'sla.breached',
      ticketId: event.ticketId,
      eventId: event.eventId ?? `sla.breached:${event.ticketId}:${event.target}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      eventTo: event.status,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_IDLE)
  async handleTicketIdle(event: TicketIdleEvent): Promise<void> {
    await this.dispatchTrigger({
      trigger: 'ticket.idle',
      ticketId: event.ticketId,
      eventId: event.eventId ?? `idle:${event.ticketId}:${event.idleMinutes}`,
      depth: event.automationDepth ?? 0,
      chainId: event.automationChainId ?? randomUUID(),
      now: event.evaluatedAt,
    });
  }

  async dispatchTrigger(input: TriggerDispatchInput): Promise<void> {
    try {
      const rules = await this.rulesService.getActiveRulesForTrigger(input.trigger);
      if (rules.length === 0) {
        return;
      }

      // Loop protection #1 (T-AUT-01): stop recursion at MAX_AUTOMATION_DEPTH (5)
      if (input.depth >= MAX_AUTOMATION_DEPTH) {
        this.logger.warn(
          {
            ticketId: input.ticketId,
            trigger: input.trigger,
            depth: input.depth,
            chainId: input.chainId,
          },
          'Automation chain reached max depth; halting to prevent infinite loop',
        );
        return;
      }

      const maxRunsPerTicket = await this.appSettings.getValue<number>(
        'automation.max_runs_per_ticket',
        10,
      );

      for (const rule of rules) {
        await this.evaluateAndExecuteRule(rule, input, maxRunsPerTicket);
      }
    } catch (err) {
      // Never break the originating use case (docs/08-routing-sla-automation.md §12.5)
      this.logger.error(
        { err, trigger: input.trigger, ticketId: input.ticketId },
        'Automation trigger dispatch failed',
      );
    }
  }

  private async evaluateAndExecuteRule(
    rule: AutomationRuleEntity,
    input: TriggerDispatchInput,
    maxRunsPerTicket: number,
  ): Promise<void> {
    const startedAt = Date.now();
    const now = input.now ?? new Date();

    // Reload fresh ticket so earlier rules in position order are visible to later rules
    const ticket = await this.ticketRepo.findById(input.ticketId);
    if (!ticket) {
      return;
    }

    // For ticket.idle, also check idle_minutes threshold per rule
    if (rule.trigger === 'ticket.idle' && rule.idleMinutes !== null) {
      const idleMs = now.getTime() - ticket.lastMessageAt.getTime();
      if (idleMs < rule.idleMinutes * 60_000) {
        return;
      }
    }

    const [channel, contact] = await Promise.all([
      this.channelRepo.findById(ticket.channelId),
      this.contactRepo.findById(ticket.contactId),
    ]);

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

    const tz = bh?.timeZone ?? 'UTC';
    const localParts = this.getLocalClockParts(now, tz);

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
        content: input.messageContent ?? ticket.lastMessagePreview,
        has_attachments: input.hasAttachments ?? false,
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
        weekday: localParts.weekday,
        hour: localParts.hour,
      },
      event: {
        from: input.eventFrom ?? null,
        to: input.eventTo ?? null,
      },
    };

    if (!defaultConditionEvaluator.evaluateGroup(rule.conditions, ctx)) {
      return;
    }

    // Loop protection #2: per-event dedupe
    const alreadyRan = await this.runRepo.hasDedupeMatch(rule.id, ticket.id, input.eventId);
    if (alreadyRan) {
      return;
    }

    // Loop protection #3: max_runs_per_ticket
    const totalRuns = await this.runRepo.countRunsForTicket(ticket.id);
    if (totalRuns >= maxRunsPerTicket) {
      await this.safeCreateRun({
        ruleId: rule.id,
        ticketId: ticket.id,
        trigger: rule.trigger,
        eventId: input.eventId,
        chainId: input.chainId,
        status: 'skipped',
        actionsResult: [],
        depth: input.depth,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    const actionsResult: AutomationActionResultDto[] = [];
    let okCount = 0;
    let failCount = 0;
    let stoppedEarly = false;

    for (let index = 0; index < rule.actions.length; index += 1) {
      const action = rule.actions[index]!;
      if (stoppedEarly) {
        actionsResult.push({
          index,
          type: action.type,
          status: 'skipped',
          error: 'Skipped because a previous action failed with on_error=stop',
          output: null,
        });
        continue;
      }

      const executor = this.executors.registry.get(action.type);
      if (!executor) {
        failCount += 1;
        actionsResult.push({
          index,
          type: action.type,
          status: 'failed',
          error: `No executor registered for "${action.type}"`,
          output: null,
        });
        if (action.on_error === 'stop') {
          stoppedEarly = true;
        }
        continue;
      }

      try {
        const parsed = executor.paramsSchema.parse(action.params);
        const output = await executor.execute(
          {
            ruleId: rule.id,
            ruleName: rule.name,
            ticketId: ticket.id,
            depth: input.depth,
            chainId: input.chainId,
          },
          parsed,
        );
        okCount += 1;
        actionsResult.push({
          index,
          type: action.type,
          status: 'ok',
          error: null,
          output,
        });
      } catch (err) {
        failCount += 1;
        const message = err instanceof Error ? err.message : 'Action execution failed';
        actionsResult.push({
          index,
          type: action.type,
          status: 'failed',
          error: message,
          output: null,
        });
        if (action.on_error === 'stop') {
          stoppedEarly = true;
        }
      }
    }

    const status: AutomationRunStatus =
      failCount === 0 ? 'success' : okCount > 0 ? 'partial' : 'failed';

    await this.safeCreateRun({
      ruleId: rule.id,
      ticketId: ticket.id,
      trigger: rule.trigger,
      eventId: input.eventId,
      chainId: input.chainId,
      status,
      actionsResult,
      depth: input.depth,
      durationMs: Date.now() - startedAt,
    });
    await this.ruleRepo.recordExecutionStats(rule.id, now);
  }

  private async safeCreateRun(
    input: Parameters<AutomationRunRepository['create']>[0],
  ): Promise<void> {
    try {
      await this.runRepo.create(input);
    } catch (err) {
      // Ignore duplicate-key race on dedupe index
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (code !== 11000) {
        this.logger.error({ err, ruleId: input.ruleId }, 'Failed to persist automation run log');
      }
    }
  }

  private getLocalClockParts(date: Date, timeZone: string): { weekday: number; hour: number } {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        hour12: false,
      });
      const parts = fmt.formatToParts(date);
      const dayMap: Record<string, number> = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
      };
      const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
      const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
      return { weekday: dayMap[weekdayStr] ?? 1, hour: Number(hourStr) % 24 };
    } catch {
      return { weekday: date.getUTCDay(), hour: date.getUTCHours() };
    }
  }
}

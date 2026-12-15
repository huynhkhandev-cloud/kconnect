import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type RoutingAgentSelectedEvent,
  type RoutingNoAgentAvailableEvent,
  type RoutingTeamSelectedEvent,
  type TicketAssignedEvent,
  type TicketCreatedEvent,
  type TicketStatusChangedEvent,
  type TicketTransferredEvent,
  type TicketUpdatedEvent,
  type UserCapacityChangedEvent,
  type UserDisabledEvent,
  type UserPresenceChangedEvent,
} from '../../../common/events/domain-events.constants';
import type { RuleEvaluationContext } from '../../../common/rules/condition-evaluator.util';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  BUSINESS_HOURS_REPOSITORY,
  CATEGORY_REPOSITORY,
  isOpenAt,
  type BusinessHoursRepository,
  type CategoryRepository,
} from '../../settings';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { AssignmentStrategiesService } from './assignment-strategies.service';
import { RoutingRulesService } from './routing-rules.service';

export interface AssignTicketResult {
  assigned: boolean;
  assigneeId: string | null;
  queued: boolean;
  raced: boolean;
  reason: string;
}

@Injectable()
export class RoutingOrchestratorService {
  private readonly logger = new Logger(RoutingOrchestratorService.name);

  constructor(
    private readonly rulesService: RoutingRulesService,
    private readonly strategies: AssignmentStrategiesService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    @Inject(CATEGORY_REPOSITORY)
    private readonly categoryRepo: CategoryRepository,
    private readonly events: EventEmitter2,
  ) {}

  @OnEvent(DOMAIN_EVENTS.TICKET_CLASSIFIED)
  async handleTicketCreated(event: TicketCreatedEvent): Promise<void> {
    try {
      await this.routeCreatedTicket(event);
    } catch (err) {
      this.logger.error({ err, ticketId: event.ticketId }, 'Routing on ticket.created failed');
    }
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_TRANSFERRED)
  async handleTicketTransferred(event: TicketTransferredEvent): Promise<void> {
    if (!event.toTeamId || event.toAssigneeId) {
      return;
    }
    try {
      await this.assignTicketToTeam(event.ticketId, event.toTeamId, {
        excludeUserIds: event.fromAssigneeId ? [event.fromAssigneeId] : [],
      });
    } catch (err) {
      this.logger.error({ err, ticketId: event.ticketId }, 'Routing on ticket.transferred failed');
    }
  }

  @OnEvent(DOMAIN_EVENTS.USER_PRESENCE_CHANGED)
  async handlePresenceChanged(event: UserPresenceChangedEvent): Promise<void> {
    try {
      if (event.availability === 'online') {
        await this.drainQueuesForAgent(event.userId);
      } else if (event.availability === 'offline') {
        await this.handleAgentUnavailable(event.userId, event.changedAt);
      }
    } catch (err) {
      this.logger.error({ err, userId: event.userId }, 'Routing on presence change failed');
    }
  }

  @OnEvent(DOMAIN_EVENTS.USER_DISABLED)
  async handleUserDisabled(event: UserDisabledEvent): Promise<void> {
    try {
      await this.handleAgentUnavailable(event.userId, new Date());
    } catch (err) {
      this.logger.error({ err, userId: event.userId }, 'Routing on user.disabled failed');
    }
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  async handleTicketStatusChanged(event: TicketStatusChangedEvent): Promise<void> {
    if ((event.to === 'resolved' || event.to === 'closed') && event.teamId) {
      try {
        await this.drainTeamQueue(event.teamId);
      } catch (err) {
        this.logger.error({ err, teamId: event.teamId }, 'Queue drain on status change failed');
      }
    }
  }

  @OnEvent(DOMAIN_EVENTS.USER_CAPACITY_CHANGED)
  async handleUserCapacityChanged(event: UserCapacityChangedEvent): Promise<void> {
    if (event.maxConcurrentTickets > event.previousMaxConcurrentTickets) {
      try {
        await this.drainQueuesForAgent(event.userId);
      } catch (err) {
        this.logger.error({ err, userId: event.userId }, 'Queue drain on capacity change failed');
      }
    }
  }

  async routeCreatedTicket(event: TicketCreatedEvent, now = new Date()): Promise<void> {
    const [ticket, channel, contact] = await Promise.all([
      this.ticketRepo.findById(event.ticketId),
      this.channelRepo.findById(event.channelId),
      this.contactRepo.findById(event.contactId),
    ]);
    if (!ticket) return;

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

    const context: RuleEvaluationContext = {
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
        content: event.firstMessageContent ?? ticket.lastMessagePreview,
        has_attachments: event.hasAttachments ?? false,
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
    };

    const automationSetTeamId =
      ticket.teamId && ticket.teamId !== (channel?.defaultTeamId ?? null) ? ticket.teamId : null;
    const decision = await this.rulesService.selectTeam({
      explicitTeamId: event.explicitTeamId ?? automationSetTeamId,
      channelDefaultTeamId: channel?.defaultTeamId ?? null,
      context,
    });

    const needsPatch =
      decision.selectedTeamId !== ticket.teamId ||
      (decision.priorityOverride !== null && decision.priorityOverride !== ticket.priority) ||
      (decision.categoryIdOverride !== null && decision.categoryIdOverride !== ticket.categoryId);

    if (needsPatch) {
      await this.ticketRepo.applyRoutingDecision(ticket.id, {
        ...(decision.selectedTeamId !== ticket.teamId ? { teamId: decision.selectedTeamId } : {}),
        ...(decision.priorityOverride ? { priority: decision.priorityOverride } : {}),
        ...(decision.categoryIdOverride ? { categoryId: decision.categoryIdOverride } : {}),
      });
    }

    if (decision.matchedRules.length > 0 || decision.selectedTeamId !== ticket.teamId) {
      await this.ticketRepo.recordActivity({
        ticketId: ticket.id,
        type: 'rule_applied',
        actorType: 'system',
        actorId: null,
        payload: {
          rule_id: decision.winningRuleId,
          matched_rule_ids: decision.matchedRules.map((m) => m.ruleId),
          selection_source: decision.selectionSource,
          team_id: decision.selectedTeamId,
          priority: decision.priorityOverride,
          category_id: decision.categoryIdOverride,
        },
      });
    }

    const teamEvent: RoutingTeamSelectedEvent = {
      ticketId: ticket.id,
      teamId: decision.selectedTeamId,
      ruleId: decision.winningRuleId,
      selectionSource: decision.selectionSource,
      priority: decision.priorityOverride,
      categoryId: decision.categoryIdOverride,
      preferredAssigneeId: decision.preferredAssigneeId,
    };
    this.events.emit(DOMAIN_EVENTS.ROUTING_TEAM_SELECTED, teamEvent);

    if (!decision.selectedTeamId) {
      this.logger.warn({ ticketId: ticket.id }, 'No team matched routing rules or defaults');
      return;
    }

    // If ticket was already explicitly assigned at creation, skip Step 2
    if (ticket.assigneeId) {
      return;
    }

    await this.assignTicketToTeam(ticket.id, decision.selectedTeamId, {
      preferredAssigneeId: decision.preferredAssigneeId,
      requiredSkills: decision.requiredSkills,
      ruleId: decision.winningRuleId,
      now,
    });
  }

  /**
   * Step 2 — Reserve -> Apply -> Release pattern (docs/08-routing-sla-automation.md §3.4).
   */
  async assignTicketToTeam(
    ticketId: string,
    teamId: string,
    options: {
      preferredAssigneeId?: string | null;
      excludeUserIds?: string[];
      requiredSkills?: string[];
      visitedTeamIds?: string[];
      ruleId?: string | null;
      now?: Date;
    } = {},
  ): Promise<AssignTicketResult> {
    const now = options.now ?? new Date();
    const [ticket, team] = await Promise.all([
      this.ticketRepo.findById(ticketId),
      this.teamRepo.findById(teamId),
    ]);
    if (
      !ticket ||
      !team ||
      ticket.assigneeId ||
      (ticket.status !== 'new' && ticket.status !== 'open')
    ) {
      return {
        assigned: false,
        assigneeId: null,
        queued: false,
        raced: false,
        reason: 'not_eligible_ticket',
      };
    }

    const [contact, category] = await Promise.all([
      this.contactRepo.findById(ticket.contactId),
      ticket.categoryId ? this.categoryRepo.findById(ticket.categoryId) : Promise.resolve(null),
    ]);

    const requiredSkills = Array.from(
      new Set([...(options.requiredSkills ?? []), ...(category ? [category.slug] : [])]),
    );
    const requiredLanguage = ticket.sourceMeta.language ?? contact?.locale ?? null;

    let resolution = await this.strategies.reserveAgentForTeam({
      ticketId: ticket.id,
      team,
      preferredAssigneeId: options.preferredAssigneeId,
      lastAgentId: contact?.lastAgentId ?? null,
      excludeUserIds: options.excludeUserIds,
      requiredSkills,
      requiredLanguage,
      now,
    });

    // Team no_agent_behavior: assign_anyway picks least-loaded ignoring presence/capacity
    if (
      !resolution.assigneeId &&
      team.assignmentStrategy !== 'manual' &&
      team.noAgentBehavior === 'assign_anyway'
    ) {
      const anywayId = await this.strategies.reserveAnywayForTeam(
        team,
        options.excludeUserIds ?? [],
        now,
      );
      if (anywayId) {
        resolution = {
          ...resolution,
          assigneeId: anywayId,
          reason: 'no_agent_behavior:assign_anyway',
        };
      }
    }

    if (!resolution.assigneeId) {
      // Ensure queued_at is stamped and notify queue listeners
      const queuedAt = ticket.queuedAt ?? now;
      if (!ticket.queuedAt || ticket.teamId !== team.id) {
        await this.ticketRepo.applyRoutingDecision(ticket.id, {
          teamId: team.id,
          queuedAt,
        });
      }
      const noAgentEvent: RoutingNoAgentAvailableEvent = {
        ticketId: ticket.id,
        teamId: team.id,
        queuedAt,
        reason: resolution.reason,
      };
      this.events.emit(DOMAIN_EVENTS.ROUTING_NO_AGENT_AVAILABLE, noAgentEvent);
      return {
        assigned: false,
        assigneeId: null,
        queued: true,
        raced: false,
        reason: resolution.reason,
      };
    }

    // Apply reservation atomically on ticket side; release capacity if raced (e.g., manual claim won)
    const applied = await this.ticketRepo.applyAutoAssignmentIfUnassigned(ticket.id, {
      teamId: team.id,
      assigneeId: resolution.assigneeId,
      now,
    });

    if (!applied) {
      // Another agent claimed or assigned it first -> release reserved load counter!
      await this.userRepo.adjustOpenTicketCount(resolution.assigneeId, -1);
      return {
        assigned: false,
        assigneeId: null,
        queued: false,
        raced: true,
        reason: 'raced_with_manual_claim',
      };
    }

    await this.contactRepo.update(ticket.contactId, { lastAgentId: resolution.assigneeId });

    await this.ticketRepo.recordActivity({
      ticketId: applied.id,
      type: 'assigned',
      actorType: 'system',
      actorId: null,
      payload: {
        from: null,
        to: resolution.assigneeId,
        team_id: team.id,
        reason: {
          rule_id: options.ruleId ?? null,
          strategy: resolution.strategy,
          is_sticky: resolution.isSticky,
          candidates: resolution.candidateAgentIds.length,
          detail: resolution.reason,
        },
      },
    });

    const agentSelectedEvent: RoutingAgentSelectedEvent = {
      ticketId: applied.id,
      teamId: team.id,
      assigneeId: resolution.assigneeId,
      strategy: resolution.strategy,
      isSticky: resolution.isSticky,
    };
    this.events.emit(DOMAIN_EVENTS.ROUTING_AGENT_SELECTED, agentSelectedEvent);

    const assignedEvent: TicketAssignedEvent = {
      ticketId: applied.id,
      teamId: applied.teamId,
      assigneeId: applied.assigneeId,
      previousAssigneeId: null,
      actorId: null,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_ASSIGNED, assignedEvent);

    const updatedEvent: TicketUpdatedEvent = {
      ticketId: applied.id,
      teamId: applied.teamId,
      assigneeId: applied.assigneeId,
      changes: {
        assignee_id: applied.assigneeId,
        team_id: applied.teamId,
        status: applied.status,
      },
      version: applied.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);

    return {
      assigned: true,
      assigneeId: resolution.assigneeId,
      queued: false,
      raced: false,
      reason: resolution.reason,
    };
  }

  async drainTeamQueue(
    teamId: string,
    now = new Date(),
  ): Promise<{ assignedCount: number; fallbackCount: number }> {
    const team = await this.teamRepo.findById(teamId);
    if (!team || !team.isActive) {
      return { assignedCount: 0, fallbackCount: 0 };
    }

    const queuedTickets = await this.ticketRepo.findQueuedTicketsForTeam(team.id, 100);
    let assignedCount = 0;
    let fallbackCount = 0;

    for (const ticket of queuedTickets) {
      // Check fallback_team timeout first
      if (
        team.noAgentBehavior === 'fallback_team' &&
        team.fallbackTeamId &&
        team.fallbackTeamId !== team.id &&
        ticket.queuedAt
      ) {
        const waitedMs = now.getTime() - ticket.queuedAt.getTime();
        if (waitedMs >= team.fallbackAfterMinutes * 60_000) {
          await this.ticketRepo.applyRoutingDecision(ticket.id, {
            teamId: team.fallbackTeamId,
            queuedAt: now,
          });
          await this.ticketRepo.recordActivity({
            ticketId: ticket.id,
            type: 'rule_applied',
            actorType: 'system',
            actorId: null,
            payload: {
              reason: 'fallback_team',
              from_team_id: team.id,
              to_team_id: team.fallbackTeamId,
            },
          });
          fallbackCount++;
          const fallbackRes = await this.assignTicketToTeam(ticket.id, team.fallbackTeamId, {
            now,
          });
          if (fallbackRes.assigned) {
            assignedCount++;
          }
          continue;
        }
      }

      if (team.assignmentStrategy === 'manual') {
        continue;
      }

      const result = await this.assignTicketToTeam(ticket.id, team.id, { now });
      if (result.assigned) {
        assignedCount++;
      } else if (result.queued) {
        // No eligible agent left for this team; stop scanning remaining FIFO tickets
        break;
      }
    }

    return { assignedCount, fallbackCount };
  }

  async drainAllQueues(
    now = new Date(),
  ): Promise<{ assignedCount: number; fallbackCount: number }> {
    const queued = await this.ticketRepo.findAllQueuedTickets(200);
    const teamIds = Array.from(
      new Set(queued.map((t) => t.teamId).filter((id): id is string => Boolean(id))),
    );
    let assignedCount = 0;
    let fallbackCount = 0;

    for (const teamId of teamIds) {
      const res = await this.drainTeamQueue(teamId, now);
      assignedCount += res.assignedCount;
      fallbackCount += res.fallbackCount;
    }

    return { assignedCount, fallbackCount };
  }

  async drainQueuesForAgent(userId: string, now = new Date()): Promise<number> {
    const teams = await this.teamRepo.findTeamsByUserId(userId);
    let assigned = 0;
    for (const team of teams) {
      const res = await this.drainTeamQueue(team.id, now);
      assigned += res.assignedCount;
    }
    return assigned;
  }

  /**
   * Executes team.agentUnavailablePolicy (keep | return_to_queue | redistribute) — T-RTE-04.
   */
  async handleAgentUnavailable(
    userId: string,
    now = new Date(),
  ): Promise<{ returnedToQueue: number; redistributed: number }> {
    const activeTickets = await this.ticketRepo.findActiveTicketsByAssignee(userId);
    if (activeTickets.length === 0) {
      return { returnedToQueue: 0, redistributed: 0 };
    }

    const teamCache = new Map<string, Awaited<ReturnType<TeamRepository['findById']>>>();
    let returnedToQueue = 0;
    let redistributed = 0;

    for (const ticket of activeTickets) {
      if (!ticket.teamId) continue;
      if (!teamCache.has(ticket.teamId)) {
        teamCache.set(ticket.teamId, await this.teamRepo.findById(ticket.teamId));
      }
      const team = teamCache.get(ticket.teamId);
      if (!team || team.agentUnavailablePolicy === 'keep') {
        continue;
      }

      const unassigned = await this.ticketRepo.unassignToQueueAtomically(ticket.id, userId, now);
      if (!unassigned) {
        continue;
      }
      await this.userRepo.adjustOpenTicketCount(userId, -1);

      await this.ticketRepo.recordActivity({
        ticketId: ticket.id,
        type: 'rule_applied',
        actorType: 'system',
        actorId: null,
        payload: {
          reason: `agent_unavailable:${team.agentUnavailablePolicy}`,
          previous_assignee_id: userId,
        },
      });

      if (team.agentUnavailablePolicy === 'return_to_queue') {
        returnedToQueue++;
        this.events.emit(DOMAIN_EVENTS.ROUTING_NO_AGENT_AVAILABLE, {
          ticketId: ticket.id,
          teamId: team.id,
          queuedAt: now,
          reason: 'agent_unavailable:return_to_queue',
        } satisfies RoutingNoAgentAvailableEvent);
        this.events.emit(DOMAIN_EVENTS.TICKET_ASSIGNED, {
          ticketId: ticket.id,
          teamId: team.id,
          assigneeId: null,
          previousAssigneeId: userId,
          actorId: null,
        } satisfies TicketAssignedEvent);
        continue;
      }

      if (team.agentUnavailablePolicy === 'redistribute') {
        const res = await this.assignTicketToTeam(ticket.id, team.id, {
          excludeUserIds: [userId],
          now,
        });
        if (res.assigned) {
          redistributed++;
        } else {
          returnedToQueue++;
        }
      }
    }

    return { returnedToQueue, redistributed };
  }

  private getLocalClockParts(date: Date, timeZone: string): { weekday: number; hour: number } {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        hourCycle: 'h23',
      });
      const parts = formatter.formatToParts(date);
      const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
      const hourVal = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
      const map: Record<string, number> = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
      };
      return { weekday: map[weekdayStr] ?? date.getUTCDay(), hour: hourVal % 24 };
    } catch {
      return { weekday: date.getUTCDay(), hour: date.getUTCHours() };
    }
  }
}

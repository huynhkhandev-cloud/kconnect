import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type MessageCreatedEvent,
  type SlaStatusTransitionEvent,
  type TicketCreatedEvent,
  type TicketPriorityChangedEvent,
  type TicketStatusChangedEvent,
} from '../../../common/events/domain-events.constants';
import {
  defaultConditionEvaluator,
  type RuleEvaluationContext,
} from '../../../common/rules/condition-evaluator.util';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  BUSINESS_HOURS_REPOSITORY,
  type BusinessHoursRepository,
  type BusinessHoursScheduleSnapshot,
} from '../../settings';
import {
  TICKET_REPOSITORY,
  TicketsService,
  type TicketEntity,
  type TicketRepository,
} from '../../tickets';
import { evaluateTicketSlaState } from '../domain/sla-evaluator.util';
import type { SlaPolicyEntity } from '../domain/sla-policy.entity';
import { SLA_POLICY_REPOSITORY, type SlaPolicyRepository } from '../domain/sla-policy.repository';

@Injectable()
export class SlaEngineService {
  private readonly logger = new Logger(SlaEngineService.name);

  constructor(
    @Inject(SLA_POLICY_REPOSITORY)
    private readonly policyRepo: SlaPolicyRepository,
    @Inject(BUSINESS_HOURS_REPOSITORY)
    private readonly businessHoursRepo: BusinessHoursRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    private readonly ticketsService: TicketsService,
    private readonly events: EventEmitter2,
  ) {}

  @OnEvent(DOMAIN_EVENTS.TICKET_CLASSIFIED)
  async handleTicketCreated(event: TicketCreatedEvent): Promise<void> {
    try {
      await this.initializeSlaForTicket(event.ticketId);
    } catch (err) {
      this.logger.error({ err, ticketId: event.ticketId }, 'Failed to initialize ticket SLA');
    }
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_PRIORITY_CHANGED)
  async handlePriorityChanged(event: TicketPriorityChangedEvent): Promise<void> {
    try {
      await this.recomputeTicketSla(event.ticketId);
    } catch (err) {
      this.logger.error(
        { err, ticketId: event.ticketId },
        'Failed to recalculate SLA on priority change',
      );
    }
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  async handleStatusChanged(event: TicketStatusChangedEvent): Promise<void> {
    try {
      await this.recomputeTicketSla(event.ticketId);
    } catch (err) {
      this.logger.error(
        { err, ticketId: event.ticketId },
        'Failed to recalculate SLA on status change',
      );
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleMessageCreated(event: MessageCreatedEvent): Promise<void> {
    if (event.senderType !== 'agent' || event.isInternal) {
      return;
    }
    try {
      await this.recomputeTicketSla(event.ticketId, event.createdAt);
    } catch (err) {
      this.logger.error({ err, ticketId: event.ticketId }, 'Failed to update SLA on agent reply');
    }
  }

  async initializeSlaForTicket(ticketId: string, now = new Date()): Promise<TicketEntity | null> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) return null;

    const policy = await this.matchPolicyForTicket(ticket);
    if (!policy) return ticket;

    return this.applyPolicyEvaluation(ticket, policy, now);
  }

  async recomputeTicketSla(ticketId: string, now = new Date()): Promise<TicketEntity | null> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) return null;

    const policy = ticket.sla.policyId
      ? await this.policyRepo.findById(ticket.sla.policyId)
      : await this.matchPolicyForTicket(ticket);
    if (!policy) return ticket;

    return this.applyPolicyEvaluation(ticket, policy, now);
  }

  async evaluateDueTickets(
    now = new Date(),
    batchLimit = 500,
  ): Promise<{
    scanned: number;
    saturated: boolean;
    atRiskCount: number;
    breachedCount: number;
  }> {
    const dueTickets = await this.ticketRepo.findTicketsDueForSlaCheck(now, batchLimit);
    const saturated = dueTickets.length >= batchLimit;
    if (saturated) {
      this.logger.warn(
        { batch_limit: batchLimit },
        'SLA evaluator batch saturated; remaining tickets will be processed on next tick',
      );
    }

    let atRiskCount = 0;
    let breachedCount = 0;

    for (const ticket of dueTickets) {
      const policy = ticket.sla.policyId
        ? await this.policyRepo.findById(ticket.sla.policyId)
        : await this.matchPolicyForTicket(ticket);
      if (!policy) continue;

      const schedule = await this.resolveScheduleForPolicy(policy);
      const evaluation = evaluateTicketSlaState({
        createdAt: ticket.createdAt,
        priority: ticket.priority,
        status: ticket.status,
        firstResponseAt: ticket.firstResponseAt,
        resolvedAt: ticket.resolvedAt,
        pausedAt: ticket.sla.pausedAt,
        pausedTotalMs: ticket.sla.pausedTotalMs,
        previousStatus: ticket.sla.status,
        policy,
        schedule,
        now,
      });

      const activity =
        evaluation.triggeredEvent &&
        (evaluation.triggeredEvent.status === 'at_risk' ||
          evaluation.triggeredEvent.status === 'breached')
          ? {
              type:
                evaluation.triggeredEvent.status === 'at_risk'
                  ? ('sla_at_risk' as const)
                  : ('sla_breached' as const),
              payload: {
                policy_id: policy.id,
                target: evaluation.triggeredEvent.target,
                due_at: evaluation.triggeredEvent.dueAt.toISOString(),
              },
            }
          : undefined;

      await this.ticketsService.updateTicketSla(
        ticket.id,
        {
          policyId: evaluation.policyId,
          firstResponseDueAt: evaluation.firstResponseDueAt,
          resolutionDueAt: evaluation.resolutionDueAt,
          status: evaluation.status,
          pausedAt: evaluation.pausedAt,
          pausedTotalMs: evaluation.pausedTotalMs,
          nextCheckAt: evaluation.nextCheckAt,
        },
        activity,
      );

      if (evaluation.triggeredEvent) {
        if (evaluation.triggeredEvent.status === 'at_risk') atRiskCount++;
        if (evaluation.triggeredEvent.status === 'breached') breachedCount++;
        this.emitSlaEvent(ticket, evaluation.policyId, evaluation.triggeredEvent);
      }
    }

    return {
      scanned: dueTickets.length,
      saturated,
      atRiskCount,
      breachedCount,
    };
  }

  private async matchPolicyForTicket(ticket: TicketEntity): Promise<SlaPolicyEntity | null> {
    const activePolicies = await this.policyRepo.findAll(false);
    if (activePolicies.length === 0) return null;

    const contact = await this.contactRepo.findById(ticket.contactId);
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
    };

    // First matching non-default conditional policy wins; otherwise fall back to is_default
    for (const policy of activePolicies) {
      if (policy.isDefault) continue;
      if (policy.conditions && defaultConditionEvaluator.evaluateGroup(policy.conditions, ctx)) {
        return policy;
      }
    }

    return activePolicies.find((p) => p.isDefault) ?? null;
  }

  private async resolveScheduleForPolicy(
    policy: SlaPolicyEntity,
  ): Promise<BusinessHoursScheduleSnapshot | null> {
    if (!policy.businessHoursOnly) {
      return null;
    }
    const bh = policy.businessHoursId
      ? await this.businessHoursRepo.findById(policy.businessHoursId)
      : await this.businessHoursRepo.findDefault();
    if (!bh) return null;
    return {
      timeZone: bh.timeZone,
      weeklySchedule: bh.weeklySchedule,
      holidays: bh.holidays,
    };
  }

  private async applyPolicyEvaluation(
    ticket: TicketEntity,
    policy: SlaPolicyEntity,
    now: Date,
  ): Promise<TicketEntity | null> {
    const schedule = await this.resolveScheduleForPolicy(policy);
    const evaluation = evaluateTicketSlaState({
      createdAt: ticket.createdAt,
      priority: ticket.priority,
      status: ticket.status,
      firstResponseAt: ticket.firstResponseAt,
      resolvedAt: ticket.resolvedAt,
      pausedAt: ticket.sla.pausedAt,
      pausedTotalMs: ticket.sla.pausedTotalMs,
      previousStatus: ticket.sla.status,
      policy,
      schedule,
      now,
    });

    const activity =
      evaluation.triggeredEvent &&
      (evaluation.triggeredEvent.status === 'at_risk' ||
        evaluation.triggeredEvent.status === 'breached')
        ? {
            type:
              evaluation.triggeredEvent.status === 'at_risk'
                ? ('sla_at_risk' as const)
                : ('sla_breached' as const),
            payload: {
              policy_id: policy.id,
              target: evaluation.triggeredEvent.target,
              due_at: evaluation.triggeredEvent.dueAt.toISOString(),
            },
          }
        : undefined;

    const updated = await this.ticketsService.updateTicketSla(
      ticket.id,
      {
        policyId: evaluation.policyId,
        firstResponseDueAt: evaluation.firstResponseDueAt,
        resolutionDueAt: evaluation.resolutionDueAt,
        status: evaluation.status,
        pausedAt: evaluation.pausedAt,
        pausedTotalMs: evaluation.pausedTotalMs,
        nextCheckAt: evaluation.nextCheckAt,
      },
      activity,
    );

    if (evaluation.triggeredEvent) {
      this.emitSlaEvent(ticket, evaluation.policyId, evaluation.triggeredEvent);
    }

    return updated;
  }

  private emitSlaEvent(
    ticket: TicketEntity,
    policyId: string,
    trigger: {
      status: 'at_risk' | 'breached' | 'met';
      target: 'first_response' | 'resolution';
      dueAt: Date;
    },
  ): void {
    const payload: SlaStatusTransitionEvent = {
      ticketId: ticket.id,
      ticketCode: ticket.code,
      teamId: ticket.teamId,
      assigneeId: ticket.assigneeId,
      policyId,
      status: trigger.status,
      target: trigger.target,
      dueAt: trigger.dueAt,
    };

    const eventName =
      trigger.status === 'at_risk'
        ? DOMAIN_EVENTS.SLA_AT_RISK
        : trigger.status === 'breached'
          ? DOMAIN_EVENTS.SLA_BREACHED
          : DOMAIN_EVENTS.SLA_MET;
    this.events.emit(eventName, payload);
  }
}

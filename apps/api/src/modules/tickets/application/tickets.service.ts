import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  MAX_TAGS_PER_TICKET,
  type ChangeTicketStatusRequest,
  type CreateTicketRequest,
  type ListTicketsQuery,
  type TicketCountsResponse,
  type TicketPriority,
  type UpdateTicketRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { assertResourceAccess, canViewTicket } from '../../../common/auth/resource-policy.util';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import {
  CUSTOM_FIELD_VALIDATOR,
  type CustomFieldValidatorPort,
} from '../../../common/classification/custom-field-validator.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type TicketCreatedEvent,
  type TicketPriorityChangedEvent,
  type TicketStatusChangedEvent,
  type TicketUpdatedEvent,
} from '../../../common/events/domain-events.constants';
import { CHANNEL_REPOSITORY, type ChannelRepository } from '../../channels';
import { CONTACT_REPOSITORY, type ContactEntity, type ContactRepository } from '../../contacts';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  EMPTY_TICKET_SOURCE_META,
  TicketAggregate,
  deriveTicketSubject,
  type TicketEntity,
  type TicketSlaStateEntity,
  type TicketSourceMetaEntity,
} from '../domain/ticket.entity';
import type { TicketActivityEntity } from '../domain/ticket-activity.entity';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';

export interface HydratedTicketResult {
  ticket: TicketEntity;
  contact: ContactEntity | null;
}

export interface CreateVisitorTicketInput {
  contactId: string;
  channelId: string;
  message: string;
  contentHtml?: string | null;
  subject?: string;
  priority?: TicketPriority;
  categoryId?: string | null;
  customFields?: Record<string, unknown>;
  sourceMeta?: TicketSourceMetaEntity;
  clientMessageId?: string | null;
  externalId?: string | null;
  metadata?: Record<string, unknown>;
  relatedTicketId?: string | null;
  attachmentIds?: string[];
}

@Injectable()
export class TicketsService {
  constructor(
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: ChannelRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(CUSTOM_FIELD_VALIDATOR)
    private readonly customFieldValidator?: CustomFieldValidatorPort,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  async createTicketAsAgent(
    actor: AuthenticatedUser,
    input: CreateTicketRequest,
  ): Promise<HydratedTicketResult> {
    const [contact, channel] = await Promise.all([
      this.contactRepo.findById(input.contact_id),
      this.channelRepo.findById(input.channel_id),
    ]);
    if (!contact) {
      throw new AppError('contact_not_found', 'Contact not found');
    }
    if (!channel) {
      throw new AppError('channel_not_found', 'Channel not found');
    }

    if (input.client_message_id) {
      const existing = await this.ticketRepo.findTicketByClientMessageId(
        contact.id,
        channel.id,
        input.client_message_id,
      );
      if (existing) {
        return { ticket: existing, contact };
      }
    }

    const dedupedTags = Array.from(new Set(input.tag_ids ?? []));
    if (dedupedTags.length > MAX_TAGS_PER_TICKET) {
      throw new AppError(
        'validation_failed',
        `A ticket can have at most ${MAX_TAGS_PER_TICKET} tags`,
        [{ field: 'tag_ids', issue: `max ${MAX_TAGS_PER_TICKET} tags allowed` }],
      );
    }

    const validatedCustomFields = this.customFieldValidator
      ? await this.customFieldValidator.validateAndSanitize({
          entity: 'ticket',
          values: input.custom_fields ?? {},
          mode: 'create',
        })
      : (input.custom_fields ?? {});

    const code = await this.ticketRepo.nextTicketCode();
    const now = new Date();
    const teamId = input.team_id !== undefined ? input.team_id : channel.defaultTeamId;
    const assigneeId = input.assignee_id ?? null;

    const quotaIdempotencyKey = `ticket:${code}`;
    await this.entitlements?.consume('tickets', 1, {
      idempotencyKey: quotaIdempotencyKey,
      refType: 'ticket',
      refId: code,
    });

    let ticket: TicketEntity;
    try {
      const created = await this.ticketRepo.createWithFirstMessage({
        code,
        subject: input.subject.trim(),
        channelId: channel.id,
        channelType: channel.type,
        contactId: contact.id,
        status: assigneeId ? 'open' : 'new',
        priority: input.priority,
        categoryId: input.category_id ?? null,
        tagIds: dedupedTags,
        teamId,
        assigneeId,
        assignedAt: assigneeId ? now : null,
        queuedAt: assigneeId ? null : now,
        customFields: validatedCustomFields,
        sourceMeta: {
          ...EMPTY_TICKET_SOURCE_META,
          pageUrl: contact.lastContext.pageUrl,
          referrer: contact.lastContext.referrer,
          userAgent: contact.lastContext.userAgent,
          ipHash: contact.lastContext.ipHash,
          country: contact.lastContext.country,
          deviceType: contact.lastContext.deviceType,
          language: contact.locale,
        },
        relatedTicketId: input.related_ticket_id ?? null,
        firstMessage: {
          senderType: 'agent',
          senderId: actor.id,
          content: input.message,
          clientMessageId: input.client_message_id ?? null,
        },
        activityActorType: 'user',
        activityActorId: actor.id,
      });
      ticket = created.ticket;
    } catch (err) {
      await this.entitlements?.refund('tickets', 1, { idempotencyKey: quotaIdempotencyKey });
      throw err;
    }

    await this.contactRepo.incrementTicketCount(contact.id, 1, assigneeId ?? undefined);
    if (assigneeId) {
      await this.userRepo.adjustOpenTicketCount(assigneeId, 1, now);
    }

    const createdEvent: TicketCreatedEvent = {
      ticketId: ticket.id,
      code: ticket.code,
      teamId: ticket.teamId,
      explicitTeamId: input.team_id !== undefined ? input.team_id : null,
      assigneeId: ticket.assigneeId,
      contactId: ticket.contactId,
      channelId: ticket.channelId,
      firstMessageContent: input.message,
      hasAttachments: false,
      actorType: 'user',
      actorId: actor.id,
    };
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_CREATED, createdEvent);
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_CLASSIFIED, createdEvent);

    const routed = (await this.ticketRepo.findById(ticket.id)) ?? ticket;
    return { ticket: routed, contact };
  }

  async createTicketForVisitor(
    input: CreateVisitorTicketInput,
  ): Promise<{ ticket: TicketEntity; firstMessageId: string }> {
    const [contact, channel] = await Promise.all([
      this.contactRepo.findById(input.contactId),
      this.channelRepo.findById(input.channelId),
    ]);
    if (!contact) {
      throw new AppError('contact_not_found', 'Contact not found');
    }
    if (!channel) {
      throw new AppError('channel_not_found', 'Channel not found');
    }

    if (input.clientMessageId) {
      const existing = await this.ticketRepo.findTicketByClientMessageId(
        contact.id,
        channel.id,
        input.clientMessageId,
      );
      if (existing) {
        return { ticket: existing, firstMessageId: '' };
      }
    }

    const code = await this.ticketRepo.nextTicketCode();
    const now = new Date();
    const sourceMeta: TicketSourceMetaEntity = input.sourceMeta ?? {
      pageUrl: contact.lastContext.pageUrl,
      referrer: contact.lastContext.referrer,
      userAgent: contact.lastContext.userAgent,
      ipHash: contact.lastContext.ipHash,
      country: contact.lastContext.country,
      deviceType: contact.lastContext.deviceType,
      language: contact.locale,
    };

    const validatedCustomFields =
      this.customFieldValidator && input.customFields && Object.keys(input.customFields).length > 0
        ? await this.customFieldValidator.validateAndSanitize({
            entity: 'ticket',
            values: input.customFields,
            mode: 'update',
            touchedKeys: Object.keys(input.customFields),
          })
        : (input.customFields ?? {});

    const visitorQuotaKey = `ticket:${code}`;
    await this.entitlements?.consume('tickets', 1, {
      idempotencyKey: visitorQuotaKey,
      refType: 'ticket',
      refId: code,
    });

    let result: { ticket: TicketEntity; firstMessageId: string };
    try {
      result = await this.ticketRepo.createWithFirstMessage({
        code,
        subject: input.subject?.trim() || deriveTicketSubject(input.message),
        channelId: channel.id,
        channelType: channel.type,
        contactId: contact.id,
        status: 'new',
        priority: input.priority ?? 'normal',
        categoryId: input.categoryId ?? null,
        tagIds: [],
        teamId: channel.defaultTeamId,
        assigneeId: null,
        assignedAt: null,
        queuedAt: now,
        customFields: validatedCustomFields,
        sourceMeta,
        relatedTicketId: input.relatedTicketId ?? null,
        firstMessage: {
          senderType: 'contact',
          senderId: contact.id,
          content: input.message,
          contentHtml: input.contentHtml ?? null,
          attachmentIds: input.attachmentIds,
          clientMessageId: input.clientMessageId ?? null,
          externalId: input.externalId ?? null,
          metadata: input.metadata,
        },
        activityActorType: 'contact',
        activityActorId: contact.id,
      });
    } catch (err) {
      await this.entitlements?.refund('tickets', 1, { idempotencyKey: visitorQuotaKey });
      throw err;
    }

    await this.contactRepo.incrementTicketCount(contact.id, 1);

    const createdEvent: TicketCreatedEvent = {
      ticketId: result.ticket.id,
      code: result.ticket.code,
      teamId: result.ticket.teamId,
      explicitTeamId: null,
      assigneeId: result.ticket.assigneeId,
      contactId: result.ticket.contactId,
      channelId: result.ticket.channelId,
      firstMessageContent: input.message,
      hasAttachments: Boolean(input.attachmentIds && input.attachmentIds.length > 0),
      actorType: 'contact',
      actorId: contact.id,
    };
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_CREATED, createdEvent);
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_CLASSIFIED, createdEvent);

    const routed = (await this.ticketRepo.findById(result.ticket.id)) ?? result.ticket;
    return { ticket: routed, firstMessageId: result.firstMessageId };
  }

  async listTickets(
    actor: AuthenticatedUser,
    query: ListTicketsQuery,
  ): Promise<{
    items: HydratedTicketResult[];
    nextCursor: string | null;
    hasMore: boolean;
  }> {
    const contactIdsForSearch =
      query.q && query.q.trim().length > 0
        ? await this.contactRepo.findIdsByQuery(query.q.trim(), 50)
        : undefined;

    const page = await this.ticketRepo.list(actor, {
      status: query.status,
      priority: query.priority,
      assigneeId: query.assignee_id,
      teamId: query.team_id,
      channelId: query.channel_id,
      categoryId: query.category_id,
      tagIds: query.tag_ids,
      contactId: query.contact_id,
      slaStatus: query.sla_status,
      q: query.q,
      contactIdsForSearch,
      createdFrom: query.created_from ? new Date(query.created_from) : undefined,
      createdTo: query.created_to ? new Date(query.created_to) : undefined,
      view: query.view,
      sort: query.sort,
      cursor: query.cursor,
      limit: query.limit,
    });

    const contactIds = Array.from(new Set(page.items.map((t) => t.contactId)));
    const contacts = await this.contactRepo.findByIds(contactIds);
    const contactMap = new Map(contacts.map((c) => [c.id, c]));

    return {
      items: page.items.map((ticket) => ({
        ticket,
        contact: contactMap.get(ticket.contactId) ?? null,
      })),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };
  }

  async getCounts(actor: AuthenticatedUser): Promise<TicketCountsResponse> {
    return this.ticketRepo.counts(actor);
  }

  async getVisibleTicketEntity(actor: AuthenticatedUser, id: string): Promise<TicketEntity> {
    const ticket = await this.ticketRepo.findById(id);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    assertResourceAccess(canViewTicket(actor, ticket), 'ticket_not_found', 'Ticket not found');
    return ticket;
  }

  async getTicketById(actor: AuthenticatedUser, id: string): Promise<HydratedTicketResult> {
    const ticket = await this.getVisibleTicketEntity(actor, id);
    const contact = await this.contactRepo.findById(ticket.contactId);
    return { ticket, contact };
  }

  async updateTicket(
    actor: AuthenticatedUser,
    id: string,
    patch: UpdateTicketRequest,
    automationCtx?: { ruleId: string; depth: number; chainId: string },
  ): Promise<HydratedTicketResult> {
    const existing = await this.getVisibleTicketEntity(actor, id);
    const activityActorType: 'user' | 'automation' = automationCtx ? 'automation' : 'user';
    const activityActorId = automationCtx ? automationCtx.ruleId : actor.id;
    const aggregate = new TicketAggregate(existing);

    const priorityDiff =
      patch.priority !== undefined ? aggregate.changePriority(patch.priority) : null;

    const dedupedTags =
      patch.tag_ids !== undefined ? Array.from(new Set(patch.tag_ids)) : undefined;
    if (dedupedTags && dedupedTags.length > MAX_TAGS_PER_TICKET) {
      throw new AppError(
        'validation_failed',
        `A ticket can have at most ${MAX_TAGS_PER_TICKET} tags`,
        [{ field: 'tag_ids', issue: `max ${MAX_TAGS_PER_TICKET} tags allowed` }],
      );
    }

    const rawMergedCustomFields =
      patch.custom_fields !== undefined
        ? { ...existing.customFields, ...patch.custom_fields }
        : undefined;
    const mergedCustomFields =
      rawMergedCustomFields !== undefined && this.customFieldValidator
        ? await this.customFieldValidator.validateAndSanitize({
            entity: 'ticket',
            values: rawMergedCustomFields,
            mode: 'update',
            touchedKeys: Object.keys(patch.custom_fields ?? {}),
          })
        : rawMergedCustomFields;

    const updated = await this.ticketRepo.updateWithOptimisticLock(
      existing.id,
      patch.expected_version,
      {
        subject: patch.subject,
        priority: patch.priority,
        categoryId: patch.category_id,
        tagIds: dedupedTags,
        customFields: mergedCustomFields,
      },
    );

    const changes: Record<string, unknown> = {};
    if (patch.subject !== undefined && patch.subject !== existing.subject) {
      changes.subject = updated.subject;
    }

    if (priorityDiff?.changed) {
      changes.priority = priorityDiff.to;
      await this.ticketRepo.recordActivity({
        ticketId: updated.id,
        type: 'priority_changed',
        actorType: activityActorType,
        actorId: activityActorId,
        payload: { from: priorityDiff.from, to: priorityDiff.to },
      });

      const priorityEvent: TicketPriorityChangedEvent = {
        ticketId: updated.id,
        teamId: updated.teamId,
        assigneeId: updated.assigneeId,
        from: priorityDiff.from,
        to: priorityDiff.to,
        actorType: activityActorType,
        actorId: activityActorId,
        ...(automationCtx
          ? {
              automationDepth: automationCtx.depth + 1,
              automationChainId: automationCtx.chainId,
            }
          : {}),
      };
      await this.events.emitAsync(DOMAIN_EVENTS.TICKET_PRIORITY_CHANGED, priorityEvent);
    }

    if (patch.category_id !== undefined && patch.category_id !== existing.categoryId) {
      changes.category_id = updated.categoryId;
      await this.ticketRepo.recordActivity({
        ticketId: updated.id,
        type: 'category_changed',
        actorType: activityActorType,
        actorId: activityActorId,
        payload: { from: existing.categoryId, to: updated.categoryId },
      });
    }

    if (patch.tag_ids !== undefined) {
      changes.tag_ids = updated.tagIds;
      const beforeSet = new Set(existing.tagIds);
      const afterSet = new Set(updated.tagIds);
      for (const added of afterSet) {
        if (!beforeSet.has(added)) {
          await this.ticketRepo.recordActivity({
            ticketId: updated.id,
            type: 'tag_added',
            actorType: activityActorType,
            actorId: activityActorId,
            payload: { tag_id: added },
          });
        }
      }
      for (const removed of beforeSet) {
        if (!afterSet.has(removed)) {
          await this.ticketRepo.recordActivity({
            ticketId: updated.id,
            type: 'tag_removed',
            actorType: activityActorType,
            actorId: activityActorId,
            payload: { tag_id: removed },
          });
        }
      }
    }

    if (Object.keys(changes).length > 0 || patch.custom_fields !== undefined) {
      const updatedEvent: TicketUpdatedEvent = {
        ticketId: updated.id,
        teamId: updated.teamId,
        assigneeId: updated.assigneeId,
        changes,
        version: updated.version,
      };
      this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);
    }

    const contact = await this.contactRepo.findById(updated.contactId);
    const finalTicket = priorityDiff?.changed
      ? ((await this.ticketRepo.findById(updated.id)) ?? updated)
      : updated;
    return { ticket: finalTicket, contact };
  }

  async changeStatus(
    actor: AuthenticatedUser,
    id: string,
    input: ChangeTicketStatusRequest,
    automationCtx?: { ruleId: string; depth: number; chainId: string },
  ): Promise<HydratedTicketResult> {
    const existing = await this.getVisibleTicketEntity(actor, id);
    const activityActorType: 'user' | 'automation' = automationCtx ? 'automation' : 'user';
    const activityActorId = automationCtx ? automationCtx.ruleId : actor.id;
    if (input.status === 'resolved' && this.customFieldValidator) {
      await this.customFieldValidator.validateAndSanitize({
        entity: 'ticket',
        values: existing.customFields,
        mode: 'resolve',
      });
    }
    const aggregate = new TicketAggregate(existing);
    const transition = aggregate.changeStatus(input.status, new Date());
    const nextState = aggregate.snapshot();

    const updated = await this.ticketRepo.updateWithOptimisticLock(
      existing.id,
      input.expected_version,
      {
        status: nextState.status,
        resolvedAt: nextState.resolvedAt,
        closedAt: nextState.closedAt,
        sla: nextState.sla,
      },
    );

    const wasActive =
      existing.status === 'new' || existing.status === 'open' || existing.status === 'pending';
    const isNowActive =
      updated.status === 'new' || updated.status === 'open' || updated.status === 'pending';
    if (updated.assigneeId && wasActive && !isNowActive) {
      await this.userRepo.adjustOpenTicketCount(updated.assigneeId, -1);
    } else if (updated.assigneeId && !wasActive && isNowActive) {
      await this.userRepo.adjustOpenTicketCount(updated.assigneeId, 1);
    }

    await this.ticketRepo.recordActivity({
      ticketId: updated.id,
      type: transition.isReopen ? 'reopened' : 'status_changed',
      actorType: activityActorType,
      actorId: activityActorId,
      payload: {
        from: transition.from,
        to: transition.to,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });

    const statusEvent: TicketStatusChangedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      contactId: updated.contactId,
      from: transition.from,
      to: transition.to,
      isReopen: transition.isReopen,
      reason: input.reason ?? null,
      actorType: activityActorType,
      actorId: activityActorId,
      ...(automationCtx
        ? {
            automationDepth: automationCtx.depth + 1,
            automationChainId: automationCtx.chainId,
          }
        : {}),
    };
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_STATUS_CHANGED, statusEvent);

    const updatedEvent: TicketUpdatedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      changes: { status: updated.status },
      version: updated.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);

    const contact = await this.contactRepo.findById(updated.contactId);
    const finalTicket = (await this.ticketRepo.findById(updated.id)) ?? updated;
    return { ticket: finalTicket, contact };
  }

  async listActivities(actor: AuthenticatedUser, id: string): Promise<TicketActivityEntity[]> {
    const ticket = await this.getVisibleTicketEntity(actor, id);
    return this.ticketRepo.listActivities(ticket.id);
  }

  /**
   * Dedicated use case called by the SLA module to update denormalized tickets.sla.*
   * without directly touching the tickets collection (docs/08-routing-sla-automation.md §6).
   */
  async updateTicketSla(
    ticketId: string,
    sla: TicketSlaStateEntity,
    activity?: { type: 'sla_at_risk' | 'sla_breached'; payload: Record<string, unknown> },
  ): Promise<TicketEntity | null> {
    const updated = await this.ticketRepo.updateSlaState(ticketId, sla);
    if (!updated) {
      return null;
    }
    if (activity) {
      await this.ticketRepo.recordActivity({
        ticketId: updated.id,
        type: activity.type,
        actorType: 'system',
        actorId: null,
        payload: activity.payload,
      });
    }
    const updatedEvent: TicketUpdatedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      changes: {
        sla: {
          policy_id: updated.sla.policyId,
          status: updated.sla.status,
          first_response_due_at: updated.sla.firstResponseDueAt?.toISOString() ?? null,
          resolution_due_at: updated.sla.resolutionDueAt?.toISOString() ?? null,
        },
      },
      version: updated.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);
    return updated;
  }
}

import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  type ListMessagesQuery,
  type MarkTicketReadResponse,
  type SendMessageRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  ATTACHMENT_LINKER,
  type AttachmentLinkerPort,
} from '../../../common/storage/attachment-linker.port';
import {
  DOMAIN_EVENTS,
  type MessageCreatedEvent,
  type MessageUpdatedEvent,
  type TicketStatusChangedEvent,
  type TicketUpdatedEvent,
} from '../../../common/events/domain-events.constants';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  TicketAggregate,
  truncateMessagePreview,
  type TicketEntity,
} from '../domain/ticket.entity';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';
import {
  extractMentionUserIds,
  type CursorMessagesPage,
  type TicketMessageEntity,
} from '../domain/ticket-message.entity';
import {
  TICKET_MESSAGE_REPOSITORY,
  type TicketMessageRepository,
} from '../domain/ticket-message.repository';
import { TicketsService } from './tickets.service';

export interface SendMessageResult {
  message: TicketMessageEntity;
  ticket: TicketEntity;
  isDuplicate: boolean;
}

export interface SendContactMessageInput {
  contactId: string;
  channelId: string;
  ticketId?: string | null;
  subject?: string;
  content: string;
  contentHtml?: string | null;
  attachmentIds?: string[];
  clientMessageId?: string | null;
  externalId?: string | null;
  metadata?: Record<string, unknown>;
  categoryId?: string | null;
  customFields?: Record<string, unknown>;
}

@Injectable()
export class MessagesService {
  constructor(
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TICKET_MESSAGE_REPOSITORY)
    private readonly messageRepo: TicketMessageRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    private readonly ticketsService: TicketsService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ATTACHMENT_LINKER)
    private readonly attachmentLinker?: AttachmentLinkerPort,
  ) {}

  async listMessagesForAgent(
    actor: AuthenticatedUser,
    ticketId: string,
    query: ListMessagesQuery,
  ): Promise<CursorMessagesPage> {
    const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    return this.messageRepo.listByTicket(ticket.id, {
      cursor: query.cursor,
      afterId: query.after_id,
      limit: query.limit,
      includeInternal: actor.authType !== 'api_token' && query.include_internal,
    });
  }

  /**
   * Customer/widget history reader: strictly excludes `is_internal` notes (FR-TKT-005).
   */
  async listMessagesForContact(
    contactId: string,
    ticketId: string,
    options: { cursor?: string; afterId?: string; limit: number },
  ): Promise<CursorMessagesPage> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket || ticket.contactId !== contactId) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    return this.messageRepo.listByTicket(ticket.id, {
      cursor: options.cursor,
      afterId: options.afterId,
      limit: options.limit,
      includeInternal: false,
    });
  }

  async sendMessageAsAgent(
    actor: AuthenticatedUser,
    ticketId: string,
    input: SendMessageRequest,
  ): Promise<SendMessageResult> {
    const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    const isInternal = input.type === 'note';
    const support = Boolean(actor.supportSessionId);
    if (support && actor.supportMode !== 'elevated')
      throw new AppError('forbidden', 'Read-only support session');
    const signed = support && !actor.allowSupportToReply;
    const content = signed ? input.content + '\n\n— KConnect Support' : input.content;

    if (!isInternal && ticket.status === 'closed') {
      throw new AppError(
        'invalid_status_transition',
        'Cannot send a public reply on a closed ticket',
      );
    }

    if (input.attachment_ids.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new AppError(
        'too_many_files',
        `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments are allowed per message`,
      );
    }
    if (input.attachment_ids.length > 0 && this.attachmentLinker) {
      await this.attachmentLinker.assertOwnedAndAttachable({
        attachmentIds: input.attachment_ids,
        ticketId: ticket.id,
        uploaderType: 'user',
        uploaderId: actor.id,
      });
    }

    const mentionUserIds = extractMentionUserIds(input.content, input.mention_user_ids);
    const { message, isDuplicate } = await this.messageRepo.createIdempotent({
      ticketId: ticket.id,
      senderType: 'agent',
      senderId: signed ? null : actor.id,
      type: input.type,
      content,
      isInternal,
      mentionUserIds,
      attachmentIds: input.attachment_ids,
      clientMessageId: input.client_message_id ?? null,
    });

    if (isDuplicate) {
      return { message, ticket, isDuplicate: true };
    }

    if (input.attachment_ids.length > 0 && this.attachmentLinker) {
      await this.attachmentLinker.linkToMessage(input.attachment_ids, ticket.id, message.id);
    }

    let latestTicket = ticket;

    if (!isInternal) {
      // Auto transition new -> open atomically on first public agent reply (docs/06-api-reference.md §2.6)
      if (ticket.status === 'new') {
        const transitioned = await this.ticketRepo.transitionStatusIfEquals(
          ticket.id,
          'new',
          'open',
        );
        if (transitioned) {
          latestTicket = transitioned;
          await this.ticketRepo.recordActivity({
            ticketId: ticket.id,
            type: 'status_changed',
            actorType: 'user',
            actorId: actor.id,
            payload: { from: 'new', to: 'open', trigger: 'agent_reply' },
          });
          const statusEvent: TicketStatusChangedEvent = {
            ticketId: latestTicket.id,
            teamId: latestTicket.teamId,
            assigneeId: latestTicket.assigneeId,
            contactId: latestTicket.contactId,
            from: 'new',
            to: 'open',
            isReopen: false,
            actorType: 'user',
            actorId: actor.id,
          };
          this.events.emit(DOMAIN_EVENTS.TICKET_STATUS_CHANGED, statusEvent);
        }
      }

      const counterUpdated = await this.ticketRepo.applyPublicMessageCounters(ticket.id, {
        sentAt: message.createdAt,
        preview: truncateMessagePreview(message.content),
        senderType: 'agent',
        incrementUnreadContact: 1,
        setFirstResponseAtIfNull: message.createdAt,
      });
      if (counterUpdated) {
        latestTicket = counterUpdated;
      }

      const updatedEvent: TicketUpdatedEvent = {
        ticketId: latestTicket.id,
        teamId: latestTicket.teamId,
        assigneeId: latestTicket.assigneeId,
        changes: {
          status: latestTicket.status,
          last_message_at: latestTicket.lastMessageAt.toISOString(),
          last_message_preview: latestTicket.lastMessagePreview,
        },
        version: latestTicket.version,
      };
      this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);
    }

    this.emitMessageCreated(latestTicket, message);
    return { message, ticket: latestTicket, isDuplicate: false };
  }

  /**
   * Customer message path (REST widget & /widget socket).
   * - If no ticket exists or latest ticket is `closed`, creates a new ticket (linking `related_ticket_id`).
   * - If ticket is `resolved`, auto-reopens `resolved -> open`.
   * - If ticket is `pending`, auto-resumes `pending -> open`.
   */
  async sendMessageAsContact(input: SendContactMessageInput): Promise<SendMessageResult> {
    const contact = await this.contactRepo.findById(input.contactId);
    if (!contact) {
      throw new AppError('contact_not_found', 'Contact not found');
    }
    if (contact.isBlocked) {
      throw new AppError('forbidden', 'Unable to deliver message');
    }

    let targetTicket: TicketEntity | null = null;
    if (input.ticketId) {
      const byId = await this.ticketRepo.findById(input.ticketId);
      if (byId && byId.contactId === contact.id) {
        targetTicket = byId;
      }
    } else {
      targetTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
        contact.id,
        input.channelId,
      );
    }

    // Create a new ticket if none exists or if the previous ticket is closed (FR-TKT-012)
    const contactAttachmentIds = input.attachmentIds ?? [];
    if (contactAttachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new AppError(
        'too_many_files',
        `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments are allowed per message`,
      );
    }
    if (contactAttachmentIds.length > 0 && this.attachmentLinker) {
      await this.attachmentLinker.assertOwnedAndAttachable({
        attachmentIds: contactAttachmentIds,
        ticketId: targetTicket && targetTicket.status !== 'closed' ? targetTicket.id : null,
        uploaderType: 'contact',
        uploaderId: contact.id,
      });
    }

    if (!targetTicket || targetTicket.status === 'closed') {
      const { ticket, firstMessageId } = await this.ticketsService.createTicketForVisitor({
        contactId: contact.id,
        channelId: input.channelId,
        subject: input.subject,
        message: input.content,
        contentHtml: input.contentHtml ?? null,
        categoryId: input.categoryId ?? null,
        customFields: input.customFields,
        attachmentIds: contactAttachmentIds,
        clientMessageId: input.clientMessageId,
        externalId: input.externalId ?? null,
        metadata: input.metadata,
        relatedTicketId: targetTicket?.status === 'closed' ? targetTicket.id : null,
      });

      const createdMessage = firstMessageId
        ? await this.messageRepo.findById(firstMessageId)
        : input.clientMessageId
          ? await this.messageRepo.findByTicketAndClientMessageId(ticket.id, input.clientMessageId)
          : null;

      if (!createdMessage) {
        throw new AppError('internal_error', 'Failed to load initial message');
      }

      if (firstMessageId && contactAttachmentIds.length > 0 && this.attachmentLinker) {
        await this.attachmentLinker.linkToMessage(
          contactAttachmentIds,
          ticket.id,
          createdMessage.id,
        );
      }

      if (firstMessageId) {
        this.emitMessageCreated(ticket, createdMessage);
      }

      return {
        message: createdMessage,
        ticket,
        isDuplicate: !firstMessageId,
      };
    }

    // Append message to existing open/new/pending/resolved ticket
    const { message, isDuplicate } = await this.messageRepo.createIdempotent({
      ticketId: targetTicket.id,
      senderType: 'contact',
      senderId: contact.id,
      type: 'text',
      content: input.content,
      contentHtml: input.contentHtml ?? null,
      isInternal: false,
      mentionUserIds: [],
      attachmentIds: contactAttachmentIds,
      clientMessageId: input.clientMessageId ?? null,
      externalId: input.externalId ?? null,
      metadata: input.metadata,
    });

    if (isDuplicate) {
      return { message, ticket: targetTicket, isDuplicate: true };
    }

    if (contactAttachmentIds.length > 0 && this.attachmentLinker) {
      await this.attachmentLinker.linkToMessage(contactAttachmentIds, targetTicket.id, message.id);
    }

    let latestTicket = targetTicket;
    const agg = new TicketAggregate(targetTicket);
    const replyAction = agg.resolveCustomerReplyAction();

    if (replyAction === 'reopen' || replyAction === 'resume') {
      const transition = agg.changeStatus('open', message.createdAt);
      const nextState = agg.snapshot();
      latestTicket = await this.ticketRepo.updateWithOptimisticLock(targetTicket.id, undefined, {
        status: nextState.status,
        resolvedAt: nextState.resolvedAt,
        sla: nextState.sla,
      });
      if (transition.isReopen && latestTicket.assigneeId) {
        await this.userRepo.adjustOpenTicketCount(latestTicket.assigneeId, 1);
      }
      await this.ticketRepo.recordActivity({
        ticketId: targetTicket.id,
        type: transition.isReopen ? 'reopened' : 'status_changed',
        actorType: 'contact',
        actorId: contact.id,
        payload: {
          from: transition.from,
          to: transition.to,
          trigger: 'customer_reply',
        },
      });
      const statusEvent: TicketStatusChangedEvent = {
        ticketId: latestTicket.id,
        teamId: latestTicket.teamId,
        assigneeId: latestTicket.assigneeId,
        contactId: latestTicket.contactId,
        from: transition.from,
        to: transition.to,
        isReopen: transition.isReopen,
        actorType: 'contact',
        actorId: contact.id,
      };
      this.events.emit(DOMAIN_EVENTS.TICKET_STATUS_CHANGED, statusEvent);
    }

    const counterUpdated = await this.ticketRepo.applyPublicMessageCounters(latestTicket.id, {
      sentAt: message.createdAt,
      preview: truncateMessagePreview(message.content),
      senderType: 'contact',
      incrementUnreadAgent: 1,
    });
    if (counterUpdated) {
      latestTicket = counterUpdated;
    }

    this.emitMessageCreated(latestTicket, message);
    return { message, ticket: latestTicket, isDuplicate: false };
  }

  async sendSystemEventMessage(
    ticket: TicketEntity,
    content: string,
    metadata: Record<string, unknown> = {},
  ): Promise<TicketMessageEntity> {
    const { message } = await this.messageRepo.createIdempotent({
      ticketId: ticket.id,
      senderType: 'system',
      senderId: null,
      type: 'event',
      content,
      isInternal: true,
      mentionUserIds: [],
      attachmentIds: [],
      clientMessageId: null,
      metadata,
    });
    this.emitMessageCreated(ticket, message);
    return message;
  }

  async markReadByAgent(
    actor: AuthenticatedUser,
    ticketId: string,
    upToMessageId: string,
  ): Promise<MarkTicketReadResponse> {
    const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    const now = new Date();
    const markedIds = await this.messageRepo.markReadUpTo(
      ticket.id,
      upToMessageId,
      ['contact'],
      now,
    );
    await this.ticketRepo.resetUnreadCounter(ticket.id, 'agent');

    if (markedIds.length > 0) {
      const event: MessageUpdatedEvent = {
        ticketId: ticket.id,
        contactId: ticket.contactId,
        messageIds: markedIds,
        deliveryStatus: 'read',
        readAt: now,
      };
      this.events.emit(DOMAIN_EVENTS.MESSAGE_UPDATED, event);
    }

    return {
      ticket_id: ticket.id,
      up_to_message_id: upToMessageId,
      marked_count: markedIds.length,
      unread_count: 0,
    };
  }

  async markReadByContact(
    contactId: string,
    ticketId: string,
    upToMessageId: string,
  ): Promise<MarkTicketReadResponse> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket || ticket.contactId !== contactId) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    const now = new Date();
    const markedIds = await this.messageRepo.markReadUpTo(
      ticket.id,
      upToMessageId,
      ['agent', 'bot'],
      now,
    );
    await this.ticketRepo.resetUnreadCounter(ticket.id, 'contact');

    if (markedIds.length > 0) {
      const event: MessageUpdatedEvent = {
        ticketId: ticket.id,
        contactId: ticket.contactId,
        messageIds: markedIds,
        deliveryStatus: 'read',
        readAt: now,
      };
      this.events.emit(DOMAIN_EVENTS.MESSAGE_UPDATED, event);
    }

    return {
      ticket_id: ticket.id,
      up_to_message_id: upToMessageId,
      marked_count: markedIds.length,
      unread_count: 0,
    };
  }

  async markMessagesDelivered(ticketId: string, messageIds: string[]): Promise<string[]> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      return [];
    }
    const now = new Date();
    const updatedIds = await this.messageRepo.markDelivered(ticket.id, messageIds, now);
    if (updatedIds.length > 0) {
      const event: MessageUpdatedEvent = {
        ticketId: ticket.id,
        contactId: ticket.contactId,
        messageIds: updatedIds,
        deliveryStatus: 'delivered',
        deliveredAt: now,
      };
      this.events.emit(DOMAIN_EVENTS.MESSAGE_UPDATED, event);
    }
    return updatedIds;
  }

  async sendMessageAsAutomation(input: {
    ruleId: string;
    ticketId: string;
    type: 'text' | 'note';
    content: string;
    depth: number;
    chainId: string;
  }): Promise<SendMessageResult> {
    const ticket = await this.ticketRepo.findById(input.ticketId);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    const isInternal = input.type === 'note';
    if (!isInternal && ticket.status === 'closed') {
      throw new AppError(
        'invalid_status_transition',
        'Cannot send a public message on a closed ticket',
      );
    }

    const { message } = await this.messageRepo.createIdempotent({
      ticketId: ticket.id,
      senderType: isInternal ? 'system' : 'bot',
      senderId: null,
      type: input.type,
      content: input.content,
      isInternal,
      mentionUserIds: [],
      attachmentIds: [],
      clientMessageId: null,
      metadata: { automation_rule_id: input.ruleId },
    });

    let latestTicket = ticket;
    if (!isInternal) {
      const counterUpdated = await this.ticketRepo.applyPublicMessageCounters(ticket.id, {
        sentAt: message.createdAt,
        preview: truncateMessagePreview(message.content),
        senderType: 'bot',
        incrementUnreadContact: 1,
      });
      if (counterUpdated) {
        latestTicket = counterUpdated;
      }
    }

    const event: MessageCreatedEvent = {
      ticketId: latestTicket.id,
      teamId: latestTicket.teamId,
      assigneeId: latestTicket.assigneeId,
      contactId: latestTicket.contactId,
      messageId: message.id,
      senderType: message.senderType,
      senderId: message.senderId,
      type: message.type,
      content: message.content,
      isInternal: message.isInternal,
      mentionUserIds: message.mentionUserIds,
      attachmentIds: message.attachmentIds,
      clientMessageId: message.clientMessageId,
      deliveryStatus: message.deliveryStatus,
      createdAt: message.createdAt,
      automationDepth: input.depth + 1,
      automationChainId: input.chainId,
    };
    this.events.emit(DOMAIN_EVENTS.MESSAGE_CREATED, event);

    return { message, ticket: latestTicket, isDuplicate: false };
  }

  private emitMessageCreated(ticket: TicketEntity, message: TicketMessageEntity): void {
    const event: MessageCreatedEvent = {
      ticketId: ticket.id,
      teamId: ticket.teamId,
      assigneeId: ticket.assigneeId,
      contactId: ticket.contactId,
      messageId: message.id,
      senderType: message.senderType,
      senderId: message.senderId,
      type: message.type,
      content: message.content,
      isInternal: message.isInternal,
      mentionUserIds: message.mentionUserIds,
      attachmentIds: message.attachmentIds,
      clientMessageId: message.clientMessageId,
      deliveryStatus: message.deliveryStatus,
      createdAt: message.createdAt,
    };
    this.events.emit(DOMAIN_EVENTS.MESSAGE_CREATED, event);
  }
}

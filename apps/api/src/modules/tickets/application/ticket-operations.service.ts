import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { BulkTicketsRequest, BulkTicketsResponse } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
  type TicketUpdatedEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import type { TicketEntity } from '../domain/ticket.entity';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';
import {
  TICKET_MESSAGE_REPOSITORY,
  type TicketMessageRepository,
} from '../domain/ticket-message.repository';
import { TicketAssignmentService } from './ticket-assignment.service';
import { TicketsService, type HydratedTicketResult } from './tickets.service';

interface CachedBulkEntry {
  expiresAt: number;
  response: BulkTicketsResponse;
}

const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const MAX_IDEMPOTENCY_CACHE = 500;

@Injectable()
export class TicketOperationsService {
  private readonly idempotencyCache = new Map<string, CachedBulkEntry>();

  constructor(
    private readonly ticketsService: TicketsService,
    private readonly assignmentService: TicketAssignmentService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TICKET_MESSAGE_REPOSITORY)
    private readonly messageRepo: TicketMessageRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    private readonly events: EventEmitter2,
  ) {}

  async executeBulkAction(
    actor: AuthenticatedUser,
    input: BulkTicketsRequest,
    idempotencyKey?: string,
  ): Promise<BulkTicketsResponse> {
    const cacheKey = idempotencyKey?.trim() ? `${actor.id}::${idempotencyKey.trim()}` : null;
    if (cacheKey) {
      const cached = this.idempotencyCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.response, idempotency_replayed: true };
      }
    }

    const uniqueIds = Array.from(new Set(input.ticket_ids));
    let updatedCount = 0;
    const failed: Array<{ ticket_id: string; code: string; message: string }> = [];

    for (const ticketId of uniqueIds) {
      try {
        await this.applySingleBulkItem(actor, ticketId, input);
        updatedCount++;
      } catch (err) {
        if (err instanceof AppError) {
          failed.push({ ticket_id: ticketId, code: err.code, message: err.message });
        } else {
          failed.push({
            ticket_id: ticketId,
            code: 'internal_error',
            message: err instanceof Error ? err.message : 'Unexpected error',
          });
        }
      }
    }

    const response: BulkTicketsResponse = {
      updated_count: updatedCount,
      failed,
      idempotency_replayed: false,
    };

    if (cacheKey) {
      if (this.idempotencyCache.size >= MAX_IDEMPOTENCY_CACHE) {
        const oldest = this.idempotencyCache.keys().next().value;
        if (oldest !== undefined) this.idempotencyCache.delete(oldest);
      }
      this.idempotencyCache.set(cacheKey, {
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
        response,
      });
    }

    return response;
  }

  private async applySingleBulkItem(
    actor: AuthenticatedUser,
    ticketId: string,
    input: BulkTicketsRequest,
  ): Promise<void> {
    switch (input.action) {
      case 'assign':
        await this.assignmentService.assignTicket(actor, ticketId, {
          assignee_id: input.params.assignee_id ?? null,
        });
        return;
      case 'status':
        await this.ticketsService.changeStatus(actor, ticketId, {
          status: input.params.status!,
        });
        return;
      case 'priority':
        await this.ticketsService.updateTicket(actor, ticketId, {
          priority: input.params.priority!,
        });
        return;
      case 'add_tag': {
        const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
        const tagId = input.params.tag_id!;
        if (!ticket.tagIds.includes(tagId)) {
          await this.ticketsService.updateTicket(actor, ticketId, {
            tag_ids: [...ticket.tagIds, tagId],
          });
        }
        return;
      }
      case 'remove_tag': {
        const ticket = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
        const tagId = input.params.tag_id!;
        if (ticket.tagIds.includes(tagId)) {
          await this.ticketsService.updateTicket(actor, ticketId, {
            tag_ids: ticket.tagIds.filter((id) => id !== tagId),
          });
        }
        return;
      }
    }
  }

  /**
   * Merges `sourceTicketId` into `targetTicketId` (FR-TKT-010, T2.7.4):
   * - Re-parents all messages to target ticket
   * - Closes source ticket with merged_into_ticket_id pointer & decrements assignee load
   * - Writes `merged` activity on both tickets + immutable audit log
   */
  async mergeTickets(
    actor: AuthenticatedUser,
    sourceTicketId: string,
    targetTicketId: string,
    auditCtx: HttpAuditContext,
  ): Promise<HydratedTicketResult> {
    if (sourceTicketId === targetTicketId) {
      throw new AppError('business_rule_violated', 'Cannot merge a ticket into itself');
    }

    const [source, target] = await Promise.all([
      this.ticketsService.getVisibleTicketEntity(actor, sourceTicketId),
      this.ticketsService.getVisibleTicketEntity(actor, targetTicketId),
    ]);

    if (source.mergedIntoTicketId) {
      throw new AppError('business_rule_violated', 'Source ticket has already been merged');
    }
    if (target.status === 'closed' || target.mergedIntoTicketId) {
      throw new AppError('business_rule_violated', 'Cannot merge into a closed or merged ticket');
    }

    const now = new Date();
    const movedMessages = await this.messageRepo.reassignMessagesToTicket(source.id, target.id);
    const mergedSource = await this.ticketRepo.markTicketMerged(source.id, target.id, now);
    const updatedTarget = await this.ticketRepo.incrementMessageCountForMerge(
      target.id,
      movedMessages,
      now,
    );

    const wasSourceActive =
      source.status === 'new' || source.status === 'open' || source.status === 'pending';
    if (source.assigneeId && wasSourceActive) {
      await this.userRepo.adjustOpenTicketCount(source.assigneeId, -1);
    }

    await Promise.all([
      this.ticketRepo.recordActivity({
        ticketId: source.id,
        type: 'merged',
        actorType: 'user',
        actorId: actor.id,
        payload: {
          direction: 'into',
          target_ticket_id: target.id,
          target_code: target.code,
          moved_messages: movedMessages,
        },
      }),
      this.ticketRepo.recordActivity({
        ticketId: target.id,
        type: 'merged',
        actorType: 'user',
        actorId: actor.id,
        payload: {
          direction: 'from',
          source_ticket_id: source.id,
          source_code: source.code,
          moved_messages: movedMessages,
        },
      }),
    ]);

    const finalTarget: TicketEntity = updatedTarget ?? target;
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, {
      ticketId: finalTarget.id,
      teamId: finalTarget.teamId,
      assigneeId: finalTarget.assigneeId,
      changes: { message_count: finalTarget.messageCount },
      version: finalTarget.version,
    } satisfies TicketUpdatedEvent);

    if (mergedSource) {
      this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, {
        ticketId: mergedSource.id,
        teamId: mergedSource.teamId,
        assigneeId: mergedSource.assigneeId,
        changes: { status: 'closed', merged_into_ticket_id: target.id },
        version: mergedSource.version,
      } satisfies TicketUpdatedEvent);
    }

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ticket.merged',
      entityType: 'ticket',
      entityId: finalTarget.id,
      changes: {
        before: { source_ticket_id: source.id, target_ticket_id: target.id },
        after: { merged_into_ticket_id: target.id, moved_messages: movedMessages },
      },
      ip: auditCtx.ip,
      userAgent: auditCtx.userAgent,
      requestId: auditCtx.requestId,
    } satisfies AuditRecordEvent);

    const contact = await this.contactRepo.findById(finalTarget.contactId);
    return { ticket: finalTarget, contact };
  }
}

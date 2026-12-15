import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AssignTicketRequest, TransferTicketRequest } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { canAssignTicketToOthers } from '../../../common/auth/resource-policy.util';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type TicketAssignedEvent,
  type TicketTransferredEvent,
  type TicketUpdatedEvent,
} from '../../../common/events/domain-events.constants';
import type { HttpAuditContext } from '../../../common/http/request-audit.util';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import type { TicketEntity } from '../domain/ticket.entity';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';
import { MessagesService } from './messages.service';
import { TicketsService, type HydratedTicketResult } from './tickets.service';

function isOpenForLoadCount(status: TicketEntity['status']): boolean {
  return status === 'new' || status === 'open' || status === 'pending';
}

@Injectable()
export class TicketAssignmentService {
  constructor(
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    private readonly ticketsService: TicketsService,
    private readonly messagesService: MessagesService,
    private readonly events: EventEmitter2,
  ) {}

  async claimTicket(actor: AuthenticatedUser, ticketId: string): Promise<HydratedTicketResult> {
    const visible = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    if (!isOpenForLoadCount(visible.status)) {
      throw new AppError(
        'invalid_status_transition',
        `Cannot claim a ticket with status "${visible.status}"`,
      );
    }

    const now = new Date();
    const claimed = await this.ticketRepo.claimAtomically(visible.id, actor.id, now);
    if (!claimed) {
      throw new AppError('already_assigned', 'Ticket has already been claimed by another agent');
    }

    // Only the single winner increments open_ticket_count
    await this.userRepo.adjustOpenTicketCount(actor.id, 1, now);
    await this.contactRepo.incrementTicketCount(claimed.contactId, 0, actor.id);

    await this.ticketRepo.recordActivity({
      ticketId: claimed.id,
      type: 'assigned',
      actorType: 'user',
      actorId: actor.id,
      payload: {
        from_assignee_id: null,
        to_assignee_id: actor.id,
        mode: 'claim',
      },
    });

    const assignedEvent: TicketAssignedEvent = {
      ticketId: claimed.id,
      teamId: claimed.teamId,
      assigneeId: claimed.assigneeId,
      previousAssigneeId: null,
      actorId: actor.id,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_ASSIGNED, assignedEvent);

    const updatedEvent: TicketUpdatedEvent = {
      ticketId: claimed.id,
      teamId: claimed.teamId,
      assigneeId: claimed.assigneeId,
      changes: {
        assignee_id: claimed.assigneeId,
        status: claimed.status,
      },
      version: claimed.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);

    const contact = await this.contactRepo.findById(claimed.contactId);
    return { ticket: claimed, contact };
  }

  async assignTicket(
    actor: AuthenticatedUser,
    ticketId: string,
    input: AssignTicketRequest,
    automationCtx?: { ruleId: string; depth: number; chainId: string },
    supervision?: HttpAuditContext,
  ): Promise<HydratedTicketResult> {
    const visible = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    if (supervision && !isOpenForLoadCount(visible.status)) {
      throw new AppError('invalid_status_transition', 'Supervision requires an active ticket');
    }
    const activityActorType: 'user' | 'automation' = automationCtx ? 'automation' : 'user';
    const activityActorId = automationCtx ? automationCtx.ruleId : actor.id;

    const targetAssigneeId = input.assignee_id;
    const isSelfAssign = targetAssigneeId === actor.id;
    const isSelfUnassign = targetAssigneeId === null && visible.assigneeId === actor.id;

    if (!isSelfAssign && !isSelfUnassign && !canAssignTicketToOthers(actor, visible)) {
      throw new AppError('forbidden', 'Only team leads, managers, or admins can assign others');
    }

    if (targetAssigneeId !== null) {
      const targetUser = await this.userRepo.findById(targetAssigneeId);
      if (!targetUser || targetUser.status !== 'active') {
        throw new AppError('user_not_found', 'Target agent not found or inactive');
      }
    }

    const now = new Date();
    const { previous, updated } = await this.ticketRepo.assignOrTransferAtomically(visible.id, {
      expectedVersion: input.expected_version,
      assigneeId: targetAssigneeId,
      assignedAt: targetAssigneeId ? now : null,
      queuedAt: targetAssigneeId ? null : now,
      openIfNew: targetAssigneeId !== null,
      supervisorAudit: supervision
        ? {
            ...supervision,
            actorType: 'user',
            actorId: actor.id,
            action: 'ticket.supervisor_assigned',
            entityType: 'ticket',
            entityId: visible.id,
            changes: {
              before: { assignee_id: visible.assigneeId },
              after: { assignee_id: targetAssigneeId },
            },
          }
        : undefined,
    });

    if (updated.assigneeId) {
      await this.contactRepo.incrementTicketCount(updated.contactId, 0, updated.assigneeId);
    }

    await this.ticketRepo.recordActivity({
      ticketId: updated.id,
      type: 'assigned',
      actorType: activityActorType,
      actorId: activityActorId,
      payload: {
        from_assignee_id: previous.assigneeId,
        to_assignee_id: updated.assigneeId,
        mode: targetAssigneeId === null ? 'unassign' : 'assign',
      },
    });

    const assignedEvent: TicketAssignedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      previousAssigneeId: previous.assigneeId,
      actorType: activityActorType,
      actorId: activityActorId,
      ...(automationCtx
        ? {
            automationDepth: automationCtx.depth + 1,
            automationChainId: automationCtx.chainId,
          }
        : {}),
    };
    await this.events.emitAsync(DOMAIN_EVENTS.TICKET_ASSIGNED, assignedEvent);

    const updatedEvent: TicketUpdatedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      changes: {
        assignee_id: updated.assigneeId,
        status: updated.status,
      },
      version: updated.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);

    const contact = await this.contactRepo.findById(updated.contactId);
    return { ticket: updated, contact };
  }

  async transferTicket(
    actor: AuthenticatedUser,
    ticketId: string,
    input: TransferTicketRequest,
  ): Promise<HydratedTicketResult> {
    const visible = await this.ticketsService.getVisibleTicketEntity(actor, ticketId);

    if (input.team_id) {
      const targetTeam = await this.teamRepo.findById(input.team_id);
      if (!targetTeam || !targetTeam.isActive) {
        throw new AppError('team_not_found', 'Target team not found');
      }
    }

    if (input.assignee_id) {
      const targetUser = await this.userRepo.findById(input.assignee_id);
      if (!targetUser || targetUser.status !== 'active') {
        throw new AppError('user_not_found', 'Target agent not found or inactive');
      }
    }

    // If transferring to a team without specifying a new assignee, release the previous agent
    const nextTeamId = input.team_id !== undefined ? input.team_id : visible.teamId;
    const nextAssigneeId =
      input.assignee_id !== undefined
        ? input.assignee_id
        : input.team_id !== undefined && input.team_id !== visible.teamId
          ? null
          : visible.assigneeId;

    const now = new Date();
    const { previous, updated } = await this.ticketRepo.assignOrTransferAtomically(visible.id, {
      expectedVersion: input.expected_version,
      teamId: nextTeamId,
      assigneeId: nextAssigneeId,
      assignedAt: nextAssigneeId ? now : null,
      queuedAt: nextAssigneeId ? null : now,
      openIfNew: nextAssigneeId !== null,
    });

    if (updated.assigneeId) {
      await this.contactRepo.incrementTicketCount(updated.contactId, 0, updated.assigneeId);
    }

    await this.ticketRepo.recordActivity({
      ticketId: updated.id,
      type: 'transferred',
      actorType: 'user',
      actorId: actor.id,
      payload: {
        from_team_id: previous.teamId,
        to_team_id: updated.teamId,
        from_assignee_id: previous.assigneeId,
        to_assignee_id: updated.assigneeId,
        note: input.note,
      },
    });

    await this.messagesService.sendSystemEventMessage(
      updated,
      `Ticket transferred — handover note: ${input.note}`,
      {
        event_kind: 'transfer',
        from_team_id: previous.teamId,
        to_team_id: updated.teamId,
        from_assignee_id: previous.assigneeId,
        to_assignee_id: updated.assigneeId,
        actor_id: actor.id,
      },
    );

    const transferredEvent: TicketTransferredEvent = {
      ticketId: updated.id,
      fromTeamId: previous.teamId,
      toTeamId: updated.teamId,
      fromAssigneeId: previous.assigneeId,
      toAssigneeId: updated.assigneeId,
      note: input.note,
      actorId: actor.id,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_TRANSFERRED, transferredEvent);

    const assignedEvent: TicketAssignedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      previousAssigneeId: previous.assigneeId,
      actorId: actor.id,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_ASSIGNED, assignedEvent);

    const updatedEvent: TicketUpdatedEvent = {
      ticketId: updated.id,
      teamId: updated.teamId,
      assigneeId: updated.assigneeId,
      changes: {
        team_id: updated.teamId,
        assignee_id: updated.assigneeId,
        status: updated.status,
      },
      version: updated.version,
    };
    this.events.emit(DOMAIN_EVENTS.TICKET_UPDATED, updatedEvent);

    const contact = await this.contactRepo.findById(updated.contactId);
    return { ticket: updated, contact };
  }
}

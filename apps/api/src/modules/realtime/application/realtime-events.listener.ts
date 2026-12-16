import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { Inject, Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  TEAM_MEMBERSHIP_LOOKUP,
  type TeamMembershipLookupPort,
} from '../../../common/auth/team-membership-lookup.port';
import {
  DOMAIN_EVENTS,
  type ContactUpdatedEvent,
  type EntitlementsChangedEvent,
  type MessageCreatedEvent,
  type MessageUpdatedEvent,
  type RoutingNoAgentAvailableEvent,
  type TicketAssignedEvent,
  type TicketCreatedEvent,
  type TicketStatusChangedEvent,
  type TicketUpdatedEvent,
  type UserPresenceChangedEvent,
  type UserSessionsRevokedEvent,
} from '../../../common/events/domain-events.constants';
import {
  boardRoom,
  supportRoom,
  billingRoom,
  contactRoom,
  entitlementRoom,
  teamRoom,
  ticketRoom,
  userRoom,
} from '../domain/rooms.util';
import { REALTIME_EMITTER, type RealtimeEmitterPort } from '../domain/realtime-emitter.port';

export interface NotificationRealtimePayload {
  userId: string;
  notification: Record<string, unknown>;
}

/**
 * Translates process-internal domain events into Socket.IO room emissions
 * so core use cases stay 100% transport-agnostic (docs/07-realtime-events.md §8, T1.5.3).
 */
@Injectable()
export class RealtimeEventsListener {
  constructor(
    @Inject(REALTIME_EMITTER)
    private readonly emitter: RealtimeEmitterPort,
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamLookup: TeamMembershipLookupPort,
  ) {}

  @OnEvent(DOMAIN_EVENTS.INVOICE_PAID)
  handleInvoicePaid(event: { workspaceId: string; invoiceId: string }): void {
    this.emitter.emitToAgentRooms([billingRoom(event.workspaceId)], 'billing.invoice_paid', {
      workspace_id: event.workspaceId,
      invoice_id: event.invoiceId,
    });
  }

  @OnEvent(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED)
  handleEntitlementsChanged(event: EntitlementsChangedEvent): void {
    this.emitter.emitToAgentRooms([entitlementRoom(event.workspaceId)], 'entitlements.updated', {
      workspace_id: event.workspaceId,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_CREATED)
  @OnEvent(DOMAIN_EVENTS.TICKET_UPDATED)
  @OnEvent(DOMAIN_EVENTS.TICKET_ASSIGNED)
  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  @OnEvent(DOMAIN_EVENTS.ROUTING_NO_AGENT_AVAILABLE)
  @OnEvent(DOMAIN_EVENTS.SLA_AT_RISK)
  @OnEvent(DOMAIN_EVENTS.SLA_BREACHED)
  @OnEvent(DOMAIN_EVENTS.SLA_MET)
  @OnEvent(DOMAIN_EVENTS.USER_CAPACITY_CHANGED)
  @OnEvent(DOMAIN_EVENTS.USER_DISABLED)
  handleBoardUpdate(event: { ticketId?: string }): void {
    this.emitter.emitToAgentRooms([boardRoom()], 'board.updated', {
      ticket_id: event.ticketId ?? null,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_CREATED)
  handleTicketCreated(event: TicketCreatedEvent): void {
    const rooms: string[] = [boardRoom()];
    if (event.teamId) rooms.push(teamRoom(event.teamId));
    if (event.assigneeId) rooms.push(userRoom(event.assigneeId));

    this.emitter.emitToAgentRooms(rooms, 'ticket.created', {
      ticket_id: event.ticketId,
      code: event.code,
      team_id: event.teamId,
      assignee_id: event.assigneeId,
      contact_id: event.contactId,
      channel_id: event.channelId,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_UPDATED)
  handleTicketUpdated(event: TicketUpdatedEvent): void {
    const rooms: string[] = [ticketRoom(event.ticketId)];
    if (event.teamId) rooms.push(teamRoom(event.teamId));
    if (event.assigneeId) rooms.push(userRoom(event.assigneeId));

    this.emitter.emitToAgentRooms(rooms, 'ticket.updated', {
      ticket_id: event.ticketId,
      changes: event.changes,
      version: event.version,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_ASSIGNED)
  handleTicketAssigned(event: TicketAssignedEvent): void {
    const rooms: string[] = [ticketRoom(event.ticketId)];
    if (event.teamId) rooms.push(teamRoom(event.teamId));
    if (event.assigneeId) rooms.push(userRoom(event.assigneeId));
    if (event.previousAssigneeId) rooms.push(userRoom(event.previousAssigneeId));

    this.emitter.emitToAgentRooms(rooms, 'ticket.assigned', {
      ticket_id: event.ticketId,
      assignee_id: event.assigneeId,
      previous_assignee_id: event.previousAssigneeId,
      team_id: event.teamId,
      actor_id: event.actorId,
    });
  }

  @OnEvent(DOMAIN_EVENTS.TICKET_STATUS_CHANGED)
  handleTicketStatusChanged(event: TicketStatusChangedEvent): void {
    const rooms: string[] = [ticketRoom(event.ticketId)];
    if (event.teamId) rooms.push(teamRoom(event.teamId));

    this.emitter.emitToAgentRooms(rooms, 'ticket.status_changed', {
      ticket_id: event.ticketId,
      from: event.from,
      to: event.to,
      is_reopen: event.isReopen,
      actor_type: event.actorType,
      actor_id: event.actorId,
    });

    this.emitter.emitToWidgetRooms([contactRoom(event.contactId)], 'ticket.updated', {
      ticket_id: event.ticketId,
      status: event.to,
    });

    if (event.to === 'resolved') {
      this.emitter.emitToWidgetRooms([contactRoom(event.contactId)], 'ticket.resolved', {
        ticket_id: event.ticketId,
        csat_requested: true,
      });
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  handleMessageCreated(event: MessageCreatedEvent): void {
    const agentRooms: string[] = [ticketRoom(event.ticketId)];
    if (event.assigneeId) agentRooms.push(userRoom(event.assigneeId));
    if (event.teamId) agentRooms.push(teamRoom(event.teamId));

    const payload = {
      message: {
        id: event.messageId,
        ticket_id: event.ticketId,
        sender_type: event.senderType,
        sender_id: event.senderId,
        type: event.type,
        content: event.content,
        is_internal: event.isInternal,
        mention_user_ids: event.mentionUserIds,
        attachment_ids: event.attachmentIds,
        client_message_id: event.clientMessageId,
        delivery_status: event.deliveryStatus,
        created_at: event.createdAt.toISOString(),
      },
    };

    this.emitter.emitToAgentRooms(agentRooms, 'message.created', payload);

    // Support sockets only receive an invalidation. Reads still require a live,
    // audited support session and pass through the private note filter.
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId && !event.isInternal) {
      this.emitter.emitToAgentRooms([supportRoom(workspaceId)], 'support.inbox_changed', {});
    }

    // FR-TKT-005: Internal notes MUST NEVER be delivered to the widget audience
    if (!event.isInternal) {
      this.emitter.emitToWidgetRooms([contactRoom(event.contactId)], 'message.created', {
        message: {
          id: event.messageId,
          ticket_id: event.ticketId,
          sender_type: event.senderType,
          type: event.type,
          content: event.content,
          attachment_ids: event.attachmentIds,
          client_message_id: event.clientMessageId,
          delivery_status: event.deliveryStatus,
          created_at: event.createdAt.toISOString(),
        },
      });
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_UPDATED)
  handleMessageUpdated(event: MessageUpdatedEvent): void {
    const payload = {
      ticket_id: event.ticketId,
      message_ids: event.messageIds,
      delivery_status: event.deliveryStatus,
      delivered_at: event.deliveredAt ? event.deliveredAt.toISOString() : null,
      read_at: event.readAt ? event.readAt.toISOString() : null,
    };

    this.emitter.emitToAgentRooms([ticketRoom(event.ticketId)], 'message.updated', payload);
    this.emitter.emitToWidgetRooms([contactRoom(event.contactId)], 'message.updated', payload);
  }

  @OnEvent(DOMAIN_EVENTS.USER_PRESENCE_CHANGED)
  async handlePresenceChanged(event: UserPresenceChangedEvent): Promise<void> {
    const memberships = await this.teamLookup.findMembershipsByUserId(event.userId);
    const rooms = [boardRoom(), ...memberships.map((m) => teamRoom(m.teamId))];
    this.emitter.emitToAgentRooms(rooms, 'presence.changed', {
      user_id: event.userId,
      availability: event.availability,
      changed_at: event.changedAt.toISOString(),
    });
  }

  @OnEvent(DOMAIN_EVENTS.USER_SESSIONS_REVOKED)
  async handleSessionsRevoked(event: UserSessionsRevokedEvent): Promise<void> {
    await this.emitter.revokeUserSockets(event.userId, event.reason);
  }

  @OnEvent(DOMAIN_EVENTS.CONTACT_UPDATED)
  handleContactUpdated(event: ContactUpdatedEvent): void {
    this.emitter.emitToAgentRooms([boardRoom()], 'contact.updated', {
      contact_id: event.contactId,
      changes: event.changes,
    });
  }

  @OnEvent('notification.created')
  handleNotificationCreated(payload: NotificationRealtimePayload): void {
    this.emitter.emitToAgentRooms([userRoom(payload.userId)], 'notification.created', {
      notification: payload.notification,
    });
  }

  @OnEvent(DOMAIN_EVENTS.ROUTING_NO_AGENT_AVAILABLE)
  handleRoutingNoAgentAvailable(event: RoutingNoAgentAvailableEvent): void {
    this.emitter.emitToAgentRooms([boardRoom(), teamRoom(event.teamId)], 'ticket.queue_changed', {
      ticket_id: event.ticketId,
      team_id: event.teamId,
      queued_at: event.queuedAt.toISOString(),
      reason: event.reason,
    });
  }
}

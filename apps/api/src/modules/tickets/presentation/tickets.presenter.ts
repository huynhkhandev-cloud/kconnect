import type { TicketActivityResponse, TicketResponse } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { ContactEntity } from '../../contacts';
import type { TicketEntity } from '../domain/ticket.entity';
import type { TicketActivityEntity } from '../domain/ticket-activity.entity';

export function presentTicket(
  ticket: TicketEntity,
  contact: ContactEntity | null,
  actor?: AuthenticatedUser,
): TicketResponse {
  const includeContact =
    actor?.authType !== 'api_token' || actor.apiTokenScopes?.includes('contacts:read');
  return {
    id: ticket.id,
    code: ticket.code,
    subject: ticket.subject,
    channel_id: ticket.channelId,
    channel_type: ticket.channelType,
    contact_id: ticket.contactId,
    contact:
      includeContact && contact
        ? {
            id: contact.id,
            name: contact.name,
            email: contact.email,
            avatar_url: contact.avatarUrl,
          }
        : null,
    status: ticket.status,
    priority: ticket.priority,
    category_id: ticket.categoryId,
    tag_ids: [...ticket.tagIds],
    team_id: ticket.teamId,
    assignee_id: ticket.assigneeId,
    assigned_at: ticket.assignedAt ? ticket.assignedAt.toISOString() : null,
    queued_at: ticket.queuedAt ? ticket.queuedAt.toISOString() : null,
    custom_fields: { ...ticket.customFields },
    source_meta: {
      page_url: ticket.sourceMeta.pageUrl,
      referrer: ticket.sourceMeta.referrer,
      user_agent: ticket.sourceMeta.userAgent,
      ip_hash: ticket.sourceMeta.ipHash,
      country: ticket.sourceMeta.country,
      device_type: ticket.sourceMeta.deviceType,
      language: ticket.sourceMeta.language,
    },
    last_message_at: ticket.lastMessageAt.toISOString(),
    last_message_preview: ticket.lastMessagePreview,
    last_message_sender_type: ticket.lastMessageSenderType,
    last_customer_message_at: ticket.lastCustomerMessageAt
      ? ticket.lastCustomerMessageAt.toISOString()
      : null,
    message_count: ticket.messageCount,
    unread_agent_count: ticket.unreadAgentCount,
    unread_contact_count: ticket.unreadContactCount,
    first_response_at: ticket.firstResponseAt ? ticket.firstResponseAt.toISOString() : null,
    resolved_at: ticket.resolvedAt ? ticket.resolvedAt.toISOString() : null,
    closed_at: ticket.closedAt ? ticket.closedAt.toISOString() : null,
    sla: {
      policy_id: ticket.sla.policyId,
      first_response_due_at: ticket.sla.firstResponseDueAt
        ? ticket.sla.firstResponseDueAt.toISOString()
        : null,
      resolution_due_at: ticket.sla.resolutionDueAt
        ? ticket.sla.resolutionDueAt.toISOString()
        : null,
      status: ticket.sla.status,
      paused_at: ticket.sla.pausedAt ? ticket.sla.pausedAt.toISOString() : null,
      paused_total_ms: ticket.sla.pausedTotalMs,
      next_check_at: ticket.sla.nextCheckAt ? ticket.sla.nextCheckAt.toISOString() : null,
    },
    merged_into_ticket_id: ticket.mergedIntoTicketId,
    related_ticket_id: ticket.relatedTicketId,
    version: ticket.version,
    created_at: ticket.createdAt.toISOString(),
    updated_at: ticket.updatedAt.toISOString(),
  };
}

export function presentTicketActivity(activity: TicketActivityEntity): TicketActivityResponse {
  return {
    id: activity.id,
    ticket_id: activity.ticketId,
    type: activity.type,
    actor_type: activity.actorType,
    actor_id: activity.actorId,
    payload: { ...activity.payload },
    created_at: activity.createdAt.toISOString(),
  };
}

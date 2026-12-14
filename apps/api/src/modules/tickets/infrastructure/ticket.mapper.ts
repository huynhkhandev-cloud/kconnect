import {
  EMPTY_TICKET_SOURCE_META,
  INITIAL_TICKET_SLA,
  type TicketEntity,
} from '../domain/ticket.entity';
import type { TicketActivityEntity } from '../domain/ticket-activity.entity';
import type { HydratedTicketDocument } from './schemas/ticket.schema';
import type { HydratedTicketActivityDocument } from './schemas/ticket-activity.schema';

export function mapTicketDocToEntity(doc: HydratedTicketDocument): TicketEntity {
  const src = doc.source_meta;
  const sla = doc.sla;
  return {
    id: doc._id.toHexString(),
    code: doc.code,
    subject: doc.subject,
    channelId: doc.channel_id.toHexString(),
    channelType: doc.channel_type,
    contactId: doc.contact_id.toHexString(),
    status: doc.status,
    priority: doc.priority,
    categoryId: doc.category_id ? doc.category_id.toHexString() : null,
    tagIds: Array.isArray(doc.tag_ids) ? doc.tag_ids.map((id) => id.toHexString()) : [],
    teamId: doc.team_id ? doc.team_id.toHexString() : null,
    assigneeId: doc.assignee_id ? doc.assignee_id.toHexString() : null,
    assignedAt: doc.assigned_at ?? null,
    queuedAt: doc.queued_at ?? null,
    customFields:
      doc.custom_fields && typeof doc.custom_fields === 'object' ? { ...doc.custom_fields } : {},
    sourceMeta: {
      pageUrl: src?.page_url ?? EMPTY_TICKET_SOURCE_META.pageUrl,
      referrer: src?.referrer ?? EMPTY_TICKET_SOURCE_META.referrer,
      userAgent: src?.user_agent ?? EMPTY_TICKET_SOURCE_META.userAgent,
      ipHash: src?.ip_hash ?? EMPTY_TICKET_SOURCE_META.ipHash,
      country: src?.country ?? EMPTY_TICKET_SOURCE_META.country,
      deviceType: src?.device_type ?? EMPTY_TICKET_SOURCE_META.deviceType,
      language: src?.language ?? EMPTY_TICKET_SOURCE_META.language,
    },
    lastMessageAt: doc.last_message_at ?? doc.created_at,
    lastMessagePreview: doc.last_message_preview ?? '',
    lastMessageSenderType: doc.last_message_sender_type ?? 'contact',
    lastCustomerMessageAt: doc.last_customer_message_at ?? null,
    messageCount: doc.message_count ?? 0,
    unreadAgentCount: doc.unread_agent_count ?? 0,
    unreadContactCount: doc.unread_contact_count ?? 0,
    firstResponseAt: doc.first_response_at ?? null,
    resolvedAt: doc.resolved_at ?? null,
    closedAt: doc.closed_at ?? null,
    sla: {
      policyId: sla?.policy_id ? sla.policy_id.toHexString() : INITIAL_TICKET_SLA.policyId,
      firstResponseDueAt: sla?.first_response_due_at ?? null,
      resolutionDueAt: sla?.resolution_due_at ?? null,
      status: sla?.status ?? INITIAL_TICKET_SLA.status,
      pausedAt: sla?.paused_at ?? null,
      pausedTotalMs: sla?.paused_total_ms ?? 0,
      nextCheckAt: sla?.next_check_at ?? null,
    },
    mergedIntoTicketId: doc.merged_into_ticket_id ? doc.merged_into_ticket_id.toHexString() : null,
    relatedTicketId: doc.related_ticket_id ? doc.related_ticket_id.toHexString() : null,
    csatResponseId: doc.csat_response_id ? doc.csat_response_id.toHexString() : null,
    followerIds: Array.isArray(doc.follower_ids)
      ? doc.follower_ids.map((id) => id.toHexString())
      : [],
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version ?? 0,
  };
}

export function mapTicketActivityDocToEntity(
  doc: HydratedTicketActivityDocument,
): TicketActivityEntity {
  return {
    id: doc._id.toHexString(),
    ticketId: doc.ticket_id.toHexString(),
    type: doc.type,
    actorType: doc.actor_type,
    actorId: doc.actor_id ? doc.actor_id.toHexString() : null,
    payload: doc.payload && typeof doc.payload === 'object' ? { ...doc.payload } : {},
    createdAt: doc.created_at,
  };
}

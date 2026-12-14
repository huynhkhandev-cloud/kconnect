import type {
  ContactDetailResponse,
  ContactRecentTicketSummary,
  ContactResponse,
} from '@kconnect/shared';
import type { ContactEntity } from '../domain/contact.entity';

export function presentContact(contact: ContactEntity): ContactResponse {
  return {
    id: contact.id,
    external_id: contact.externalId,
    name: contact.name,
    email: contact.email,
    phone: contact.phone,
    avatar_url: contact.avatarUrl,
    visitor_ids: [...contact.visitorIds],
    is_identity_verified: contact.isIdentityVerified,
    locale: contact.locale,
    custom_fields: { ...contact.customFields },
    tag_ids: [...contact.tagIds],
    notes: contact.notes,
    last_seen_at: contact.lastSeenAt.toISOString(),
    last_context: {
      page_url: contact.lastContext.pageUrl,
      referrer: contact.lastContext.referrer,
      user_agent: contact.lastContext.userAgent,
      ip_hash: contact.lastContext.ipHash,
      country: contact.lastContext.country,
      device_type: contact.lastContext.deviceType,
    },
    ticket_count: contact.ticketCount,
    last_agent_id: contact.lastAgentId,
    is_blocked: contact.isBlocked,
    created_at: contact.createdAt.toISOString(),
    updated_at: contact.updatedAt.toISOString(),
  };
}

export function presentContactDetail(
  contact: ContactEntity,
  recentTickets: ContactRecentTicketSummary[],
): ContactDetailResponse {
  return {
    ...presentContact(contact),
    recent_tickets: recentTickets,
  };
}

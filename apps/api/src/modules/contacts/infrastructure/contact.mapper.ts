import { EMPTY_CONTACT_CONTEXT, type ContactEntity } from '../domain/contact.entity';
import type { HydratedContactDocument } from './schemas/contact.schema';

export function mapContactDocToEntity(doc: HydratedContactDocument): ContactEntity {
  const ctx = doc.last_context;
  return {
    id: doc._id.toHexString(),
    externalId: doc.external_id ?? null,
    name: doc.name ?? null,
    email: doc.email ?? null,
    phone: doc.phone ?? null,
    avatarUrl: doc.avatar_url ?? null,
    visitorIds: Array.isArray(doc.visitor_ids) ? [...doc.visitor_ids] : [],
    isIdentityVerified: Boolean(doc.is_identity_verified),
    locale: doc.locale ?? null,
    customFields:
      doc.custom_fields && typeof doc.custom_fields === 'object' ? { ...doc.custom_fields } : {},
    tagIds: Array.isArray(doc.tag_ids) ? doc.tag_ids.map((id) => id.toHexString()) : [],
    notes: doc.notes ?? '',
    lastSeenAt: doc.last_seen_at ?? doc.created_at,
    lastContext: {
      pageUrl: ctx?.page_url ?? EMPTY_CONTACT_CONTEXT.pageUrl,
      referrer: ctx?.referrer ?? EMPTY_CONTACT_CONTEXT.referrer,
      userAgent: ctx?.user_agent ?? EMPTY_CONTACT_CONTEXT.userAgent,
      ipHash: ctx?.ip_hash ?? EMPTY_CONTACT_CONTEXT.ipHash,
      country: ctx?.country ?? EMPTY_CONTACT_CONTEXT.country,
      deviceType: ctx?.device_type ?? EMPTY_CONTACT_CONTEXT.deviceType,
    },
    ticketCount: doc.ticket_count ?? 0,
    lastAgentId: doc.last_agent_id ? doc.last_agent_id.toHexString() : null,
    isBlocked: Boolean(doc.is_blocked),
    mergedIntoContactId: doc.merged_into_contact_id
      ? doc.merged_into_contact_id.toHexString()
      : null,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

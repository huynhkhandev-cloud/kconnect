import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import {
  cursorPaginationQuerySchema,
  isoDateTimeSchema,
  objectIdSchema,
  pagePaginationQuerySchema,
} from './common.schema';
import { ticketPrioritySchema, ticketStatusSchema } from './enums.constants';

export const deviceTypeSchema = z.enum(['desktop', 'mobile', 'tablet', 'bot', 'unknown']);
export type DeviceType = z.infer<typeof deviceTypeSchema>;

export const contactContextSchema = z
  .object({
    page_url: z.string().nullable(),
    referrer: z.string().nullable(),
    user_agent: z.string().nullable(),
    ip_hash: z.string().nullable(),
    country: z.string().nullable(),
    device_type: deviceTypeSchema,
  })
  .strict();

export type ContactContextDto = z.infer<typeof contactContextSchema>;

export const sessionContextInputSchema = z
  .object({
    page_url: z.string().trim().max(2048).optional().nullable(),
    referrer: z.string().trim().max(2048).optional().nullable(),
    user_agent: z.string().trim().max(512).optional().nullable(),
    language: z.string().trim().max(32).optional().nullable(),
  })
  .strict();

export type SessionContextInput = z.infer<typeof sessionContextInputSchema>;

export const identifyContactPayloadSchema = z
  .object({
    external_id: z.string().trim().min(1).max(160).optional(),
    email: z.string().trim().email().max(255).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    phone: z.string().trim().min(3).max(40).optional(),
    locale: z.string().trim().min(2).max(16).optional(),
    hash: z.string().trim().min(16).max(128).optional(),
    attributes: safeRecordMapSchema.optional(),
  })
  .strict();

export type IdentifyContactPayload = z.infer<typeof identifyContactPayloadSchema>;

export const createContactRequestSchema = z
  .object({
    external_id: z.string().trim().min(1).max(160).nullable().optional(),
    name: z.string().trim().min(1).max(160).nullable().optional(),
    email: z.string().trim().email().max(255).nullable().optional(),
    phone: z.string().trim().min(3).max(40).nullable().optional(),
    avatar_url: z.string().url().max(1024).nullable().optional(),
    locale: z.string().trim().min(2).max(16).nullable().optional(),
    custom_fields: safeRecordMapSchema.optional(),
    tag_ids: z.array(objectIdSchema).max(20).optional(),
    notes: z.string().max(4000).optional(),
  })
  .strict();

export type CreateContactRequest = z.infer<typeof createContactRequestSchema>;

export const updateContactRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160).nullable().optional(),
    email: z.string().trim().email().max(255).nullable().optional(),
    phone: z.string().trim().min(3).max(40).nullable().optional(),
    avatar_url: z.string().url().max(1024).nullable().optional(),
    locale: z.string().trim().min(2).max(16).nullable().optional(),
    custom_fields: safeRecordMapSchema.optional(),
    tag_ids: z.array(objectIdSchema).max(20).optional(),
    notes: z.string().max(4000).optional(),
    is_blocked: z.boolean().optional(),
  })
  .strict();

export type UpdateContactRequest = z.infer<typeof updateContactRequestSchema>;

const commaSeparatedObjectIdsSchema = z.preprocess((value) => {
  if (typeof value === 'string') {
    const parts = value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : undefined;
  }
  return value;
}, z.array(objectIdSchema).max(20).optional());

export const listContactsQuerySchema = pagePaginationQuerySchema
  .extend({
    q: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(255).optional(),
    external_id: z.string().trim().min(1).max(160).optional(),
    tag_ids: commaSeparatedObjectIdsSchema,
  })
  .strict();

export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

export const contactRecentTicketSummarySchema = z
  .object({
    id: objectIdSchema,
    code: z.string(),
    subject: z.string(),
    status: ticketStatusSchema,
    priority: ticketPrioritySchema,
    created_at: isoDateTimeSchema,
    last_message_at: isoDateTimeSchema,
  })
  .strict();

export type ContactRecentTicketSummary = z.infer<typeof contactRecentTicketSummarySchema>;

export const contactResponseSchema = z
  .object({
    id: objectIdSchema,
    external_id: z.string().nullable(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    avatar_url: z.string().nullable(),
    visitor_ids: z.array(z.string()),
    is_identity_verified: z.boolean(),
    locale: z.string().nullable(),
    custom_fields: z.record(z.string(), z.unknown()),
    tag_ids: z.array(objectIdSchema),
    notes: z.string(),
    last_seen_at: isoDateTimeSchema,
    last_context: contactContextSchema,
    ticket_count: z.number().int().min(0),
    last_agent_id: objectIdSchema.nullable(),
    is_blocked: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type ContactResponse = z.infer<typeof contactResponseSchema>;

export const contactDetailResponseSchema = contactResponseSchema
  .extend({
    recent_tickets: z.array(contactRecentTicketSummarySchema),
  })
  .strict();

export type ContactDetailResponse = z.infer<typeof contactDetailResponseSchema>;

export const contactTicketsQuerySchema = cursorPaginationQuerySchema.strict();
export type ContactTicketsQuery = z.infer<typeof contactTicketsQuerySchema>;

export const mergeContactRequestSchema = z
  .object({
    source_contact_id: objectIdSchema,
  })
  .strict();

export type MergeContactRequest = z.infer<typeof mergeContactRequestSchema>;

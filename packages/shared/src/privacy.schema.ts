import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import {
  CHANNEL_TYPES,
  MESSAGE_SENDER_TYPES,
  MESSAGE_TYPES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from './enums.constants';
import { ATTACHMENT_UPLOADER_TYPES } from './files.schema';

export const contactExportContactSchema = z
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
    notes: z.string(),
    last_seen_at: isoDateTimeSchema,
    last_context: z.record(z.string(), z.unknown()),
    ticket_count: z.number().int().min(0),
    is_blocked: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export const contactDataExportResponseSchema = z
  .object({
    exported_at: isoDateTimeSchema,
    dpo_contact_email: z.string().nullable(),
    contact: contactExportContactSchema,
    tickets: z.array(
      z
        .object({
          id: objectIdSchema,
          code: z.string(),
          subject: z.string(),
          channel_type: z.enum(CHANNEL_TYPES),
          status: z.enum(TICKET_STATUSES),
          priority: z.enum(TICKET_PRIORITIES),
          created_at: isoDateTimeSchema,
          first_response_at: isoDateTimeSchema.nullable(),
          resolved_at: isoDateTimeSchema.nullable(),
          closed_at: isoDateTimeSchema.nullable(),
        })
        .strict(),
    ),
    messages: z.array(
      z
        .object({
          id: objectIdSchema,
          ticket_id: objectIdSchema,
          sender_type: z.enum(MESSAGE_SENDER_TYPES),
          type: z.enum(MESSAGE_TYPES),
          content: z.string(),
          created_at: isoDateTimeSchema,
        })
        .strict(),
    ),
    attachments: z.array(
      z
        .object({
          id: objectIdSchema,
          ticket_id: objectIdSchema.nullable(),
          message_id: objectIdSchema.nullable(),
          original_name: z.string(),
          mime_type: z.string(),
          size_bytes: z.number().int().min(0),
          uploaded_by_type: z.enum(ATTACHMENT_UPLOADER_TYPES),
          created_at: isoDateTimeSchema,
        })
        .strict(),
    ),
    csat_responses: z.array(
      z
        .object({
          id: objectIdSchema,
          ticket_id: objectIdSchema,
          rating: z.number().int().min(1).max(5),
          comment: z.string().nullable(),
          submitted_at: isoDateTimeSchema,
        })
        .strict(),
    ),
  })
  .strict();

export type ContactDataExportResponse = z.infer<typeof contactDataExportResponseSchema>;

export const contactErasureResponseSchema = z
  .object({
    contact_id: objectIdSchema,
    tickets_affected: z.number().int().min(0),
    messages_redacted: z.number().int().min(0),
    attachments_removed: z.number().int().min(0),
    csat_comments_redacted: z.number().int().min(0),
    erased_at: isoDateTimeSchema,
  })
  .strict();

export type ContactErasureResponse = z.infer<typeof contactErasureResponseSchema>;

export const retentionRunResultSchema = z
  .object({
    ran_at: isoDateTimeSchema,
    tickets_redacted: z.number().int().min(0),
    messages_redacted: z.number().int().min(0),
    attachments_removed: z.number().int().min(0),
    anonymous_contacts_purged: z.number().int().min(0),
    notifications_purged: z.number().int().min(0),
    automation_runs_purged: z.number().int().min(0),
  })
  .strict();

export type RetentionRunResult = z.infer<typeof retentionRunResultSchema>;

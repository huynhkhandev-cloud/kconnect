import { z } from 'zod';
import { safeRecordMapSchema, widgetSettingsSchema } from './channels.schema';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { identifyContactPayloadSchema } from './contacts.schema';
import { ticketStatusSchema } from './enums.constants';

export const widgetPageContextSchema = z
  .object({
    url: z.string().trim().max(2048).optional(),
    referrer: z.string().trim().max(2048).optional(),
    title: z.string().trim().max(300).optional(),
  })
  .strict();

export const createWidgetSessionRequestSchema = z
  .object({
    channel_token: z.string().trim().min(8).max(128),
    visitor_id: z.string().trim().min(8).max(128),
    identity: identifyContactPayloadSchema.optional(),
    page: widgetPageContextSchema.optional(),
    language: z.string().trim().min(2).max(16).optional(),
  })
  .strict();

export type CreateWidgetSessionRequest = z.infer<typeof createWidgetSessionRequestSchema>;

export const widgetSessionResponseSchema = z
  .object({
    session_token: z.string(),
    expires_in: z.number().int().positive(),
    contact: z
      .object({
        id: objectIdSchema,
        name: z.string().nullable(),
        email: z.string().nullable(),
        is_identity_verified: z.boolean(),
      })
      .strict(),
    channel: z
      .object({
        id: objectIdSchema,
        name: z.string(),
        widget_settings: widgetSettingsSchema,
        is_online: z.boolean(),
        offline_reason: z.literal('quota_exceeded').optional(),
      })
      .strict(),
    ticket: z
      .object({
        id: objectIdSchema,
        code: z.string(),
        status: ticketStatusSchema,
        unread_contact_count: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    unread_count: z.number().int().nonnegative(),
  })
  .strict();

export type WidgetSessionResponse = z.infer<typeof widgetSessionResponseSchema>;

export const patchWidgetContactRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(255).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    attributes: safeRecordMapSchema.optional(),
    /** Honeypot field — bots fill it, real visitors leave it empty. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type PatchWidgetContactRequest = z.infer<typeof patchWidgetContactRequestSchema>;

export const widgetSendMessageRequestSchema = z
  .object({
    content: z.string().trim().min(1).max(10_000),
    attachment_ids: z.array(objectIdSchema).max(5).default([]),
    client_message_id: z.string().trim().min(1).max(128).optional(),
    topic: z.string().trim().min(1).max(100).optional(),
    category_id: objectIdSchema.optional(),
    custom_fields: safeRecordMapSchema.optional(),
    /** Honeypot field — bots fill it, real visitors leave it empty. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type WidgetSendMessageRequest = z.infer<typeof widgetSendMessageRequestSchema>;

export const widgetListMessagesQuerySchema = z
  .object({
    cursor: objectIdSchema.optional(),
    after_id: objectIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export type WidgetListMessagesQuery = z.infer<typeof widgetListMessagesQuerySchema>;

export const widgetOfflineMessageRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(255),
    message: z.string().trim().min(1).max(5000),
    topic: z.string().trim().min(1).max(100).optional(),
    custom_fields: safeRecordMapSchema.optional(),
    /** Honeypot field — bots fill it, real visitors leave it empty. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type WidgetOfflineMessageRequest = z.infer<typeof widgetOfflineMessageRequestSchema>;

export const widgetMessageResponseSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema,
    sender_type: z.enum(['contact', 'agent', 'bot', 'system']),
    type: z.enum(['text', 'file', 'note', 'event']),
    content: z.string(),
    attachment_ids: z.array(objectIdSchema),
    client_message_id: z.string().nullable(),
    delivery_status: z.enum(['sent', 'delivered', 'read', 'failed']),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type WidgetMessageResponse = z.infer<typeof widgetMessageResponseSchema>;

export const widgetProactiveValidateRequestSchema = z
  .object({
    trigger_id: z.string().trim().min(1).max(64),
    page_url: z.string().trim().max(2048).default(''),
  })
  .strict();

export type WidgetProactiveValidateRequest = z.infer<typeof widgetProactiveValidateRequestSchema>;

export const widgetProactiveValidateResponseSchema = z
  .object({
    allowed: z.boolean(),
    trigger_id: z.string(),
    message: z.string().nullable(),
    reason: z.string(),
  })
  .strict();

export type WidgetProactiveValidateResponse = z.infer<typeof widgetProactiveValidateResponseSchema>;

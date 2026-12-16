import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { objectIdSchema } from './common.schema';

export const emailChannelConfigSchema = z
  .object({
    inbound_address: z.string().trim().email().max(254),
    outbound_from: z.string().trim().email().max(254),
    outbound_name: z.string().trim().min(1).max(120).default('Support'),
    webhook_secret: z.string().trim().min(16).max(256),
    auto_reply_enabled: z.boolean().default(false),
  })
  .strict();

export type EmailChannelConfig = z.infer<typeof emailChannelConfigSchema>;

export const inboundEmailWebhookRequestSchema = z
  .object({
    message_id: z.string().trim().min(1).max(500),
    in_reply_to: z.string().trim().max(500).nullable().optional(),
    references: z.array(z.string().trim().max(500)).max(50).default([]),
    from_email: z.string().trim().email().max(254),
    from_name: z.string().trim().max(160).nullable().optional(),
    to_email: z.string().trim().email().max(254),
    subject: z.string().trim().max(500).default('(No subject)'),
    text: z.string().max(100_000).optional(),
    html: z.string().max(200_000).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    is_bounce: z.boolean().default(false),
    bounce_reason: z.string().trim().max(500).optional(),
    metadata: safeRecordMapSchema.optional(),
  })
  .strict();

export type InboundEmailWebhookRequest = z.infer<typeof inboundEmailWebhookRequestSchema>;

export const inboundEmailWebhookResponseSchema = z
  .object({
    status: z.enum([
      'queued',
      'ticket_created',
      'reply_appended',
      'duplicate',
      'bounce_recorded',
      'ignored_auto_reply',
      'ignored_blocked',
    ]),
    ticket_id: objectIdSchema.nullable(),
    ticket_code: z.string().nullable(),
    message_id: objectIdSchema.nullable(),
  })
  .strict();

export type InboundEmailWebhookResponse = z.infer<typeof inboundEmailWebhookResponseSchema>;

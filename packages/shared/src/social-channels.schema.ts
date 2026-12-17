import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const SOCIAL_CHANNEL_KINDS = [
  'facebook_page',
  'zalo_oa',
  'zalo_personal',
  'facebook_personal',
] as const;
export const socialChannelKindSchema = z.enum(SOCIAL_CHANNEL_KINDS);
export type SocialChannelKind = z.infer<typeof socialChannelKindSchema>;

export const OFFICIAL_SOCIAL_CHANNEL_KINDS = ['facebook_page', 'zalo_oa'] as const;
export const PERSONAL_SOCIAL_CHANNEL_KINDS = ['zalo_personal', 'facebook_personal'] as const;

export const SOCIAL_ACCOUNT_HEALTH_STATUSES = [
  'ok',
  'token_expiring',
  'revoked',
  'rate_limited',
  'paused_anomaly',
  'disconnected',
] as const;
export const socialAccountHealthStatusSchema = z.enum(SOCIAL_ACCOUNT_HEALTH_STATUSES);
export type SocialAccountHealthStatus = z.infer<typeof socialAccountHealthStatusSchema>;

export const OUTBOUND_DELIVERY_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'dead_letter',
] as const;
export const outboundDeliveryStatusSchema = z.enum(OUTBOUND_DELIVERY_STATUSES);
export type OutboundDeliveryStatus = z.infer<typeof outboundDeliveryStatusSchema>;

export const PERSONAL_CHANNEL_RISK_NOTICE_VERSION = '2026-12-v1';

export const zaloChannelConfigSchema = z
  .object({
    app_id: z.string().trim().min(1).max(128),
    oa_id: z.string().trim().min(1).max(128),
    oa_secret_key: z.string().trim().min(8).max(256),
    access_token: z.string().trim().min(8).max(2048),
    refresh_token: z.string().trim().min(8).max(2048).optional(),
    api_base_url: z.string().url().optional(),
  })
  .strict();

export const facebookChannelConfigSchema = z
  .object({
    page_id: z.string().trim().min(1).max(128),
    app_secret: z.string().trim().min(8).max(256),
    page_access_token: z.string().trim().min(8).max(2048),
    verify_token: z.string().trim().min(4).max(256),
    graph_api_base_url: z.string().url().optional(),
  })
  .strict();

export const zaloWebhookAttachmentSchema = z.object({
  type: z.string().min(1),
  payload: z
    .object({
      url: z.string().optional(),
      thumbnail: z.string().optional(),
      name: z.string().optional(),
    })
    .passthrough()
    .optional(),
});

export const zaloWebhookEventSchema = z
  .object({
    app_id: z.string().min(1),
    event_name: z.string().min(1),
    timestamp: z.union([z.string(), z.number()]).transform((v) => String(v)),
    sender: z
      .object({
        id: z.string().min(1),
      })
      .passthrough(),
    recipient: z
      .object({
        id: z.string().min(1),
      })
      .passthrough()
      .optional(),
    message: z
      .object({
        msg_id: z.string().min(1),
        text: z.string().optional(),
        attachments: z.array(zaloWebhookAttachmentSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const facebookMessagingEventSchema = z
  .object({
    sender: z.object({ id: z.string().min(1) }).passthrough(),
    recipient: z.object({ id: z.string().min(1) }).passthrough(),
    timestamp: z.number().optional(),
    message: z
      .object({
        mid: z.string().min(1),
        text: z.string().optional(),
        is_echo: z.boolean().optional(),
        attachments: z
          .array(
            z
              .object({
                type: z.string().min(1),
                payload: z
                  .object({
                    url: z.string().optional(),
                  })
                  .passthrough()
                  .optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const facebookWebhookPayloadSchema = z
  .object({
    object: z.literal('page'),
    entry: z.array(
      z
        .object({
          id: z.string().min(1),
          time: z.number().optional(),
          messaging: z.array(facebookMessagingEventSchema).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export const socialInboundTicketItemSchema = z
  .object({
    status: z.enum([
      'ticket_created',
      'reply_appended',
      'duplicate',
      'ignored_unsupported',
      'ignored_blocked',
      'ignored_echo',
    ]),
    ticket_id: objectIdSchema.nullable(),
    ticket_code: z.string().nullable(),
    message_id: objectIdSchema.nullable(),
  })
  .strict();

export const socialInboundWebhookResponseSchema = z
  .object({
    channel_type: z.enum(['zalo', 'facebook']),
    processed_count: z.number().int().min(0),
    items: z.array(socialInboundTicketItemSchema),
  })
  .strict();

export type ZaloChannelConfig = z.infer<typeof zaloChannelConfigSchema>;
export type FacebookChannelConfig = z.infer<typeof facebookChannelConfigSchema>;
export type ZaloWebhookEvent = z.infer<typeof zaloWebhookEventSchema>;
export type FacebookWebhookPayload = z.infer<typeof facebookWebhookPayloadSchema>;
export type SocialInboundTicketItem = z.infer<typeof socialInboundTicketItemSchema>;
export type SocialInboundWebhookResponse = z.infer<typeof socialInboundWebhookResponseSchema>;

export const connectOfficialSocialAccountRequestSchema = z
  .object({
    kind: z.enum(OFFICIAL_SOCIAL_CHANNEL_KINDS),
    external_id: z.string().trim().min(2).max(128),
    display_name: z.string().trim().min(1).max(160),
    access_token: z.string().trim().min(8).max(4096),
    refresh_token: z.string().trim().min(8).max(4096).optional(),
    webhook_secret: z.string().trim().min(8).max(256).optional(),
    app_id: z.string().trim().min(1).max(128).optional(),
    verify_token: z.string().trim().min(4).max(256).optional(),
    token_expires_in_seconds: z.number().int().min(60).max(31_536_000).optional(),
    api_base_url: z.string().trim().url().optional(),
  })
  .strict();
export type ConnectOfficialSocialAccountRequest = z.infer<
  typeof connectOfficialSocialAccountRequestSchema
>;

export const connectPersonalSocialAccountRequestSchema = z
  .object({
    kind: z.enum(PERSONAL_SOCIAL_CHANNEL_KINDS),
    external_id: z.string().trim().min(2).max(128),
    display_name: z.string().trim().min(1).max(160),
    session_blob: z.string().trim().min(12).max(16_384),
    risk_consent_version: z.literal(PERSONAL_CHANNEL_RISK_NOTICE_VERSION),
    risk_consent_accepted: z.literal(true),
    daily_message_cap: z.number().int().min(5).max(500).default(100),
    min_delay_ms: z.number().int().min(1000).max(60_000).default(3000),
  })
  .strict();
export type ConnectPersonalSocialAccountRequest = z.infer<
  typeof connectPersonalSocialAccountRequestSchema
>;

export const channelCapabilitiesDtoSchema = z
  .object({
    kind: socialChannelKindSchema,
    can_send_freeform: z.boolean(),
    window_ends_at: isoDateTimeSchema.nullable(),
    requires_template: z.boolean(),
    messaging_tag: z
      .enum(['STANDARD', 'HUMAN_AGENT', 'ZALO_CS', 'ZALO_ZNS', 'PERSONAL'])
      .nullable(),
    reason: z.string().nullable(),
    max_attachment_bytes: z.number().int().positive(),
    allows_ai_auto_reply: z.boolean(),
    allows_campaigns: z.boolean(),
  })
  .strict();
export type ChannelCapabilitiesDto = z.infer<typeof channelCapabilitiesDtoSchema>;

export const sendZnsTemplateRequestSchema = z
  .object({
    account_id: objectIdSchema,
    recipient_phone: z
      .string()
      .trim()
      .regex(/^(0|\+?84)[0-9]{8,10}$/, 'must be a valid Vietnamese phone number'),
    template_id: z.string().trim().min(1).max(128),
    params: z.record(z.string().min(1).max(64), z.string().max(500)),
    is_otp: z.boolean().default(false),
    ticket_id: objectIdSchema.optional(),
  })
  .strict();
export type SendZnsTemplateRequest = z.infer<typeof sendZnsTemplateRequestSchema>;

export const channelAccountDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    kind: socialChannelKindSchema,
    external_id: z.string(),
    display_name: z.string(),
    status: socialAccountHealthStatusSchema,
    token_expires_at: isoDateTimeSchema.nullable(),
    token_expiry_alert_level: z.enum(['none', '7d', '3d', '1d', 'expired']),
    last_activity_at: isoDateTimeSchema.nullable(),
    last_error: z.string().nullable(),
    is_personal: z.boolean(),
    risk_consent_version: z.string().nullable(),
    risk_consent_accepted_at: isoDateTimeSchema.nullable(),
    daily_message_cap: z.number().int().nullable(),
    daily_sent_count: z.number().int().min(0),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type ChannelAccountDto = z.infer<typeof channelAccountDtoSchema>;

export const outboundDeliveryDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    channel_account_id: objectIdSchema,
    ticket_id: objectIdSchema.nullable(),
    message_id: z.string(),
    external_message_id: z.string().nullable(),
    kind: socialChannelKindSchema,
    status: outboundDeliveryStatusSchema,
    messaging_tag: z.string().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int().min(0),
    cost_vnd: z.number().min(0),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type OutboundDeliveryDto = z.infer<typeof outboundDeliveryDtoSchema>;

export const listOutboundDeliveriesQuerySchema = z
  .object({
    status: outboundDeliveryStatusSchema.optional(),
    channel_account_id: objectIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type ListOutboundDeliveriesQuery = z.infer<typeof listOutboundDeliveriesQuerySchema>;

export const reportPersonalAnomalyRequestSchema = z
  .object({
    reason: z.enum(['forced_logout', 'captcha', 'verification_prompt', 'rate_limit_ban_risk']),
    detail: z.string().trim().max(500).optional(),
  })
  .strict();
export type ReportPersonalAnomalyRequest = z.infer<typeof reportPersonalAnomalyRequestSchema>;

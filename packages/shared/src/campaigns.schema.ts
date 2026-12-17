import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

// Personal channels are intentionally EXCLUDED from campaigns (D-024, docs/24 §1)
export const CAMPAIGN_CHANNELS = ['email', 'zalo_zns', 'zalo_oa', 'facebook_messenger'] as const;
export const campaignChannelSchema = z.enum(CAMPAIGN_CHANNELS);
export type CampaignChannel = z.infer<typeof campaignChannelSchema>;

export const CAMPAIGN_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'paused',
  'completed',
  'cancelled',
  'failed',
] as const;
export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

export const CAMPAIGN_RECIPIENT_STATUSES = [
  'queued',
  'skipped_no_consent',
  'skipped_suppressed',
  'skipped_no_address',
  'skipped_ineligible',
  'sent',
  'delivered',
  'opened',
  'clicked',
  'replied',
  'bounced',
  'complained',
  'failed',
  'unsubscribed',
] as const;
export const campaignRecipientStatusSchema = z.enum(CAMPAIGN_RECIPIENT_STATUSES);
export type CampaignRecipientStatus = z.infer<typeof campaignRecipientStatusSchema>;

export const emailBlockSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('text'),
      content: z.string().min(1).max(10_000),
      align: z.enum(['left', 'center', 'right']).default('left'),
    })
    .strict(),
  z
    .object({
      type: z.literal('button'),
      label: z.string().min(1).max(120),
      url: z.string().url(),
      background_color: z.string().max(32).default('#2563eb'),
    })
    .strict(),
  z
    .object({
      type: z.literal('image'),
      src: z.string().url(),
      alt: z.string().max(200).default(''),
    })
    .strict(),
  z.object({ type: z.literal('divider') }).strict(),
  z
    .object({
      type: z.literal('footer'),
      company_name: z.string().min(1).max(160),
      address: z.string().min(1).max(300),
    })
    .strict(),
]);
export type EmailDesignBlock = z.infer<typeof emailBlockSchema>;

export const createMessageTemplateRequestSchema = z
  .object({
    channel: campaignChannelSchema,
    name: z.string().trim().min(2).max(160),
    subject: z.string().trim().max(200).optional(),
    preheader: z.string().trim().max(200).optional(),
    blocks: z.array(emailBlockSchema).max(50).optional(),
    html: z.string().max(200_000).optional(),
    text: z.string().max(50_000).optional(),
    external_template_id: z.string().trim().max(128).optional(),
    variables: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  })
  .strict();
export type CreateMessageTemplateRequest = z.infer<typeof createMessageTemplateRequestSchema>;

export const createSendingDomainRequestSchema = z
  .object({
    domain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z]{2,})+$/, 'must be a valid domain'),
  })
  .strict();
export type CreateSendingDomainRequest = z.infer<typeof createSendingDomainRequestSchema>;

export const createSuppressionRequestSchema = z
  .object({
    channel: campaignChannelSchema,
    address: z.string().trim().min(3).max(256),
    reason: z.enum(['unsubscribe', 'hard_bounce', 'complaint', 'manual']).default('manual'),
  })
  .strict();
export type CreateSuppressionRequest = z.infer<typeof createSuppressionRequestSchema>;

export const createCampaignRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    objective: z.string().trim().max(400).optional(),
    channel: campaignChannelSchema,
    template_id: objectIdSchema,
    segment_id: objectIdSchema,
    sending_domain_id: objectIdSchema.optional(),
    scheduled_at: isoDateTimeSchema.optional(),
    timezone: z.string().trim().max(64).default('Asia/Ho_Chi_Minh'),
    is_otp: z.boolean().default(false),
  })
  .strict();
export type CreateCampaignRequest = z.infer<typeof createCampaignRequestSchema>;

export const campaignWebhookEventRequestSchema = z
  .object({
    provider_message_id: z.string().trim().min(1).max(200),
    event: z.enum(['delivered', 'opened', 'clicked', 'bounced', 'complained', 'unsubscribed']),
  })
  .strict();
export type CampaignWebhookEventRequest = z.infer<typeof campaignWebhookEventRequestSchema>;

import { z } from 'zod';
import { objectIdSchema } from './common.schema';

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

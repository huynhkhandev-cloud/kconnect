import { z } from 'zod';
import { objectIdSchema } from './common.schema';

export const API_TOKEN_SCOPES = [
  'tickets:read',
  'tickets:write',
  'contacts:read',
  'contacts:write',
  'reports:read',
  'kb:read',
] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const WEBHOOK_EVENT_TYPES = [
  'ticket.created',
  'ticket.updated',
  'ticket.status_changed',
  'ticket.assigned',
  'message.created',
  'sla.at_risk',
  'sla.breached',
  'webhook.test',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'delivered', 'failed'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const createApiTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    scopes: z.array(z.enum(API_TOKEN_SCOPES)).min(1).max(API_TOKEN_SCOPES.length),
    expires_in_days: z.number().int().min(1).max(365).nullable().optional(),
  })
  .strict();

export const apiTokenDtoSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    token_prefix: z.string(),
    scopes: z.array(z.enum(API_TOKEN_SCOPES)),
    expires_at: z.string().nullable(),
    revoked_at: z.string().nullable(),
    last_used_at: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();

export const createApiTokenResponseSchema = apiTokenDtoSchema
  .extend({
    plain_token: z.string(),
  })
  .strict();

export const createWebhookEndpointSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    url: z.string().url().max(500),
    events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1).max(WEBHOOK_EVENT_TYPES.length),
    is_active: z.boolean().optional(),
  })
  .strict();

export const updateWebhookEndpointSchema = createWebhookEndpointSchema.partial().strict();

export const webhookEndpointDtoSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    url: z.string(),
    events: z.array(z.enum(WEBHOOK_EVENT_TYPES)),
    is_active: z.boolean(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

export const createWebhookEndpointResponseSchema = webhookEndpointDtoSchema
  .extend({
    signing_secret: z.string(),
  })
  .strict();

export const webhookDeliveryDtoSchema = z
  .object({
    id: objectIdSchema,
    endpoint_id: objectIdSchema,
    delivery_id: z.string(),
    event_type: z.enum(WEBHOOK_EVENT_TYPES),
    status: z.enum(WEBHOOK_DELIVERY_STATUSES),
    attempt_count: z.number().int().min(0),
    max_attempts: z.number().int().min(1),
    response_status: z.number().int().nullable(),
    error_message: z.string().nullable(),
    next_retry_at: z.string().nullable(),
    delivered_at: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();

export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;
export type ApiTokenDto = z.infer<typeof apiTokenDtoSchema>;
export type CreateApiTokenResponse = z.infer<typeof createApiTokenResponseSchema>;
export type CreateWebhookEndpointInput = z.infer<typeof createWebhookEndpointSchema>;
export type UpdateWebhookEndpointInput = z.infer<typeof updateWebhookEndpointSchema>;
export type WebhookEndpointDto = z.infer<typeof webhookEndpointDtoSchema>;
export type CreateWebhookEndpointResponse = z.infer<typeof createWebhookEndpointResponseSchema>;
export type WebhookDeliveryDto = z.infer<typeof webhookDeliveryDtoSchema>;

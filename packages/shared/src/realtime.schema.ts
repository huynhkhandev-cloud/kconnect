import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { objectIdSchema } from './common.schema';
import { identifyContactPayloadSchema } from './contacts.schema';
import { userAvailabilitySchema } from './enums.constants';

export const WIDGET_SESSION_TTL_SECONDS = 86_400; // 24 hours (docs/09-widget-sdk.md §3)

export const realtimeErrorPayloadSchema = z
  .object({
    code: z.string(),
    message: z.string(),
  })
  .strict();

export type RealtimeErrorPayload = z.infer<typeof realtimeErrorPayloadSchema>;

export const agentTicketJoinPayloadSchema = z
  .object({
    ticket_id: objectIdSchema,
  })
  .strict();

export type AgentTicketJoinPayload = z.infer<typeof agentTicketJoinPayloadSchema>;

export const agentTicketLeavePayloadSchema = z
  .object({
    ticket_id: objectIdSchema,
  })
  .strict();

export type AgentTicketLeavePayload = z.infer<typeof agentTicketLeavePayloadSchema>;

export const agentMessageSendPayloadSchema = z
  .object({
    ticket_id: objectIdSchema,
    type: z.enum(['text', 'note']).default('text'),
    content: z.string().trim().min(1).max(10_000),
    attachment_ids: z.array(objectIdSchema).max(5).default([]),
    mention_user_ids: z.array(objectIdSchema).max(20).default([]),
    client_message_id: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type AgentMessageSendPayload = z.infer<typeof agentMessageSendPayloadSchema>;

export const agentTypingPayloadSchema = z
  .object({
    ticket_id: objectIdSchema,
    is_internal: z.boolean().default(false),
  })
  .strict();

export type AgentTypingPayload = z.infer<typeof agentTypingPayloadSchema>;

export const agentTicketReadPayloadSchema = z
  .object({
    ticket_id: objectIdSchema,
    up_to_message_id: objectIdSchema,
  })
  .strict();

export type AgentTicketReadPayload = z.infer<typeof agentTicketReadPayloadSchema>;

export const agentPresenceSetPayloadSchema = z
  .object({
    availability: userAvailabilitySchema,
  })
  .strict();

export type AgentPresenceSetPayload = z.infer<typeof agentPresenceSetPayloadSchema>;

export const widgetMessageSendPayloadSchema = z
  .object({
    content: z.string().trim().min(1).max(10_000),
    attachment_ids: z.array(objectIdSchema).max(5).default([]),
    client_message_id: z.string().trim().min(1).max(128).optional(),
    topic: z.string().trim().min(1).max(100).optional(),
    category_id: objectIdSchema.optional(),
    custom_fields: safeRecordMapSchema.optional(),
  })
  .strict();

export type WidgetMessageSendPayload = z.infer<typeof widgetMessageSendPayloadSchema>;

export const widgetTypingPayloadSchema = z.object({}).strict();

export const widgetMessageReadPayloadSchema = z
  .object({
    up_to_message_id: objectIdSchema,
  })
  .strict();

export type WidgetMessageReadPayload = z.infer<typeof widgetMessageReadPayloadSchema>;

export const widgetPageViewedPayloadSchema = z
  .object({
    url: z.string().trim().min(1).max(2048),
    title: z.string().trim().max(256).optional(),
  })
  .strict();

export type WidgetPageViewedPayload = z.infer<typeof widgetPageViewedPayloadSchema>;

export const widgetIdentifyPayloadSchema = identifyContactPayloadSchema;
export type WidgetIdentifyPayload = z.infer<typeof widgetIdentifyPayloadSchema>;

export interface RealtimeAckSuccess<TData = Record<string, unknown>> {
  ok: true;
  data?: TData;
}

export interface RealtimeAckFailure {
  ok: false;
  error: RealtimeErrorPayload;
}

export type RealtimeAck<TData = Record<string, unknown>> =
  RealtimeAckSuccess<TData> | RealtimeAckFailure;

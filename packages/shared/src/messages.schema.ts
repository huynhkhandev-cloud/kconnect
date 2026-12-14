import { z } from 'zod';
import { cursorPaginationQuerySchema, isoDateTimeSchema, objectIdSchema } from './common.schema';
import {
  deliveryStatusSchema,
  messageSenderTypeSchema,
  messageTypeSchema,
} from './enums.constants';

export const sendMessageRequestSchema = z
  .object({
    type: z.enum(['text', 'note']).default('text'),
    content: z.string().trim().min(1).max(10_000),
    attachment_ids: z.array(objectIdSchema).max(5).default([]),
    mention_user_ids: z.array(objectIdSchema).max(20).default([]),
    client_message_id: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

const booleanQueryDefaultTrueSchema = z.preprocess((value) => {
  if (value === undefined) return true;
  if (value === 'true' || value === true) return true;
  if (value === 'false' || value === false) return false;
  return value;
}, z.boolean());

export const listMessagesQuerySchema = cursorPaginationQuerySchema
  .extend({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after_id: objectIdSchema.optional(),
    include_internal: booleanQueryDefaultTrueSchema.default(true),
  })
  .strict();

export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const markTicketReadRequestSchema = z
  .object({
    up_to_message_id: objectIdSchema,
  })
  .strict();

export type MarkTicketReadRequest = z.infer<typeof markTicketReadRequestSchema>;

export const ticketMessageResponseSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema,
    sender_type: messageSenderTypeSchema,
    sender_id: objectIdSchema.nullable(),
    type: messageTypeSchema,
    content: z.string(),
    is_internal: z.boolean(),
    mention_user_ids: z.array(objectIdSchema),
    attachment_ids: z.array(objectIdSchema),
    client_message_id: z.string().nullable(),
    delivery_status: deliveryStatusSchema,
    delivered_at: isoDateTimeSchema.nullable(),
    read_at: isoDateTimeSchema.nullable(),
    edited_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type TicketMessageResponse = z.infer<typeof ticketMessageResponseSchema>;

export const markTicketReadResponseSchema = z
  .object({
    ticket_id: objectIdSchema,
    up_to_message_id: objectIdSchema,
    marked_count: z.number().int().min(0),
    unread_count: z.number().int().min(0),
  })
  .strict();

export type MarkTicketReadResponse = z.infer<typeof markTicketReadResponseSchema>;

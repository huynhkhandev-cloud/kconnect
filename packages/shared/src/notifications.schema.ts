import { z } from 'zod';
import { cursorPaginationQuerySchema, isoDateTimeSchema, objectIdSchema } from './common.schema';

export const NOTIFICATION_TYPES = [
  'ticket_assigned',
  'mention',
  'new_message',
  'sla_at_risk',
  'sla_breached',
  'automation_alert',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const optionalBooleanQuerySchema = z.preprocess((value) => {
  if (value === undefined || value === '') return undefined;
  if (value === 'true' || value === true) return true;
  if (value === 'false' || value === false) return false;
  return value;
}, z.boolean().optional());

export const listNotificationsQuerySchema = cursorPaginationQuerySchema
  .extend({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    is_read: optionalBooleanQuerySchema,
  })
  .strict();

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const markNotificationsReadRequestSchema = z
  .object({
    ids: z.array(objectIdSchema).max(100).optional(),
    all: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.all === true || (Array.isArray(v.ids) && v.ids.length > 0), {
    message: 'Provide either all: true or a non-empty ids array',
  });

export type MarkNotificationsReadRequest = z.infer<typeof markNotificationsReadRequestSchema>;

export const notificationResponseSchema = z
  .object({
    id: objectIdSchema,
    user_id: objectIdSchema,
    type: z.enum(NOTIFICATION_TYPES),
    ticket_id: objectIdSchema.nullable(),
    payload: z.record(z.string(), z.unknown()),
    is_read: z.boolean(),
    read_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type NotificationResponse = z.infer<typeof notificationResponseSchema>;

export const unreadCountResponseSchema = z
  .object({
    unread_count: z.number().int().nonnegative(),
  })
  .strict();

export type UnreadCountResponse = z.infer<typeof unreadCountResponseSchema>;

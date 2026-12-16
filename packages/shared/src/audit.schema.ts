import { z } from 'zod';
import { cursorPaginationQuerySchema, isoDateTimeSchema, objectIdSchema } from './common.schema';

export const listAuditLogsQuerySchema = cursorPaginationQuerySchema
  .extend({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    actor_id: objectIdSchema.optional(),
    entity_type: z.string().trim().min(1).max(64).optional(),
    entity_id: z.string().trim().min(1).max(128).optional(),
    action: z.string().trim().min(1).max(100).optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .strict();

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

export const auditLogResponseSchema = z
  .object({
    id: objectIdSchema,
    actor_type: z.enum(['user', 'system', 'contact', 'platform']),
    actor_id: objectIdSchema.nullable(),
    action: z.string(),
    entity_type: z.string(),
    entity_id: z.string().nullable(),
    changes: z
      .object({
        before: z.record(z.string(), z.unknown()).nullable(),
        after: z.record(z.string(), z.unknown()).nullable(),
      })
      .strict(),
    ip: z.string().nullable(),
    user_agent: z.string().nullable(),
    request_id: z.string().nullable(),
    created_at: isoDateTimeSchema,
  })
  .strict();

export type AuditLogResponse = z.infer<typeof auditLogResponseSchema>;

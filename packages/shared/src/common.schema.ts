import { z } from 'zod';
import { errorCodeSchema } from './enums.constants';

export const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

export const objectIdSchema = z
  .string()
  .regex(OBJECT_ID_REGEX, 'must be a valid 24-character hex ObjectId');

export const isoDateTimeSchema = z.iso.datetime({ offset: true });

export const apiErrorDetailSchema = z
  .object({
    field: z.string().optional(),
    issue: z.string(),
  })
  .strict();

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

export const apiErrorDetailsSchema = z.union([
  z.array(apiErrorDetailSchema),
  z.record(z.string(), z.unknown()),
]);

export type ApiErrorDetails = z.infer<typeof apiErrorDetailsSchema>;

export const apiErrorBodySchema = z
  .object({
    code: errorCodeSchema,
    message: z.string(),
    details: apiErrorDetailsSchema.optional(),
  })
  .strict();

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

export const baseMetaSchema = z
  .object({
    request_id: z.string(),
  })
  .strict();

export const pageMetaSchema = baseMetaSchema
  .extend({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().min(0),
  })
  .strict();

export const cursorMetaSchema = baseMetaSchema
  .extend({
    limit: z.number().int().min(1).max(100),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
  })
  .strict();

export const errorEnvelopeSchema = z
  .object({
    success: z.literal(false),
    data: z.null(),
    error: apiErrorBodySchema,
    meta: baseMetaSchema,
  })
  .strict();

export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

export function createSuccessEnvelopeSchema<TData extends z.ZodTypeAny>(dataSchema: TData) {
  return z
    .object({
      success: z.literal(true),
      data: dataSchema,
      error: z.null(),
      meta: baseMetaSchema,
    })
    .strict();
}

export function createPageListEnvelopeSchema<TItem extends z.ZodTypeAny>(itemSchema: TItem) {
  return z
    .object({
      success: z.literal(true),
      data: z.array(itemSchema),
      error: z.null(),
      meta: pageMetaSchema,
    })
    .strict();
}

export function createCursorListEnvelopeSchema<TItem extends z.ZodTypeAny>(itemSchema: TItem) {
  return z
    .object({
      success: z.literal(true),
      data: z.array(itemSchema),
      error: z.null(),
      meta: cursorMetaSchema,
    })
    .strict();
}

export const pagePaginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const cursorPaginationQuerySchema = z
  .object({
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const healthResponseSchema = z
  .object({
    status: z.literal('ok'),
  })
  .strict();

export const readyResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    checks: z
      .object({
        mongodb: z.enum(['up', 'down']),
        redis: z.enum(['up', 'down', 'disabled']),
      })
      .strict(),
  })
  .strict();

export const versionResponseSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    environment: z.string(),
  })
  .strict();

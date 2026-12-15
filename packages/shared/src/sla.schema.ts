import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { ticketStatusSchema } from './enums.constants';
import { conditionGroupSchema } from './routing.schema';

export const slaPriorityTargetSchema = z
  .object({
    first_response_minutes: z.number().int().min(1).max(43_200),
    resolution_minutes: z.number().int().min(1).max(432_000),
  })
  .strict()
  .refine((t) => t.resolution_minutes >= t.first_response_minutes, {
    message: 'resolution_minutes must be greater than or equal to first_response_minutes',
    path: ['resolution_minutes'],
  });

export type SlaPriorityTargetDto = z.infer<typeof slaPriorityTargetSchema>;

export const slaTargetsByPrioritySchema = z
  .object({
    low: slaPriorityTargetSchema,
    normal: slaPriorityTargetSchema,
    high: slaPriorityTargetSchema,
    urgent: slaPriorityTargetSchema,
  })
  .strict();

export type SlaTargetsByPriorityDto = z.infer<typeof slaTargetsByPrioritySchema>;

export const slaPolicyIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const createSlaPolicyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    is_default: z.boolean().default(false),
    is_active: z.boolean().default(true),
    conditions: conditionGroupSchema.nullable().default(null),
    targets: slaTargetsByPrioritySchema,
    business_hours_only: z.boolean().default(true),
    business_hours_id: objectIdSchema.nullable().default(null),
    at_risk_threshold_percent: z.number().int().min(10).max(99).default(80),
    pause_on_statuses: z.array(ticketStatusSchema).max(5).default(['pending']),
  })
  .strict();

export const updateSlaPolicyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    is_default: z.boolean().optional(),
    is_active: z.boolean().optional(),
    conditions: conditionGroupSchema.nullable().optional(),
    targets: slaTargetsByPrioritySchema.optional(),
    business_hours_only: z.boolean().optional(),
    business_hours_id: objectIdSchema.nullable().optional(),
    at_risk_threshold_percent: z.number().int().min(10).max(99).optional(),
    pause_on_statuses: z.array(ticketStatusSchema).max(5).optional(),
  })
  .strict();

export const slaPolicyResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    is_default: z.boolean(),
    is_active: z.boolean(),
    conditions: conditionGroupSchema.nullable(),
    targets: slaTargetsByPrioritySchema,
    business_hours_only: z.boolean(),
    business_hours_id: objectIdSchema.nullable(),
    at_risk_threshold_percent: z.number().int(),
    pause_on_statuses: z.array(ticketStatusSchema),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type CreateSlaPolicyRequest = z.infer<typeof createSlaPolicyRequestSchema>;
export type UpdateSlaPolicyRequest = z.infer<typeof updateSlaPolicyRequestSchema>;
export type SlaPolicyResponse = z.infer<typeof slaPolicyResponseSchema>;

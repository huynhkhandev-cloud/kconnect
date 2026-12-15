import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const submitWidgetCsatRequestSchema = z
  .object({
    ticket_id: objectIdSchema,
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict();

export type SubmitWidgetCsatRequest = z.infer<typeof submitWidgetCsatRequestSchema>;

export const submitEmailCsatRequestSchema = z
  .object({
    token: z.string().trim().min(16).max(2048),
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict();

export type SubmitEmailCsatRequest = z.infer<typeof submitEmailCsatRequestSchema>;

export const csatResponseDtoSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema,
    contact_id: objectIdSchema,
    agent_id: objectIdSchema.nullable(),
    team_id: objectIdSchema.nullable(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().nullable(),
    submitted_at: isoDateTimeSchema,
  })
  .strict();

export type CsatResponseDto = z.infer<typeof csatResponseDtoSchema>;

export const csatRequestResponseSchema = z
  .object({
    sent: z.literal(true),
    ticket_id: objectIdSchema,
    survey_url: z.string().url(),
  })
  .strict();

export type CsatRequestResponse = z.infer<typeof csatRequestResponseSchema>;

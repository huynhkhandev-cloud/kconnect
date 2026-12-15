import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { TICKET_PRIORITIES } from './enums.constants';

export const CLASSIFIER_PROVIDERS = ['keyword', 'llm'] as const;
export type ClassifierProvider = (typeof CLASSIFIER_PROVIDERS)[number];

export const CLASSIFIER_MODES = ['suggest_only', 'auto_apply'] as const;
export type ClassifierMode = (typeof CLASSIFIER_MODES)[number];

export const TICKET_SENTIMENTS = ['positive', 'neutral', 'negative'] as const;
export type TicketSentiment = (typeof TICKET_SENTIMENTS)[number];

export const TICKET_LANGUAGES = ['vi', 'en', 'unknown'] as const;
export type TicketLanguage = (typeof TICKET_LANGUAGES)[number];

export const TICKET_SUGGESTION_STATUSES = ['pending', 'applied', 'dismissed'] as const;
export type TicketSuggestionStatus = (typeof TICKET_SUGGESTION_STATUSES)[number];

export const ticketSuggestionResponseSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema,
    provider: z.enum(CLASSIFIER_PROVIDERS),
    status: z.enum(TICKET_SUGGESTION_STATUSES),
    suggested_category_id: objectIdSchema.nullable(),
    suggested_category_name: z.string().nullable(),
    suggested_priority: z.enum(TICKET_PRIORITIES).nullable(),
    sentiment: z.enum(TICKET_SENTIMENTS),
    language: z.enum(TICKET_LANGUAGES),
    confidence: z.number().min(0).max(1),
    rationale: z.string(),
    auto_applied: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type TicketSuggestionResponse = z.infer<typeof ticketSuggestionResponseSchema>;

import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const AI_MODES = ['off', 'suggest', 'auto', 'auto_outside_hours'] as const;
export type AiMode = (typeof AI_MODES)[number];
export const aiModeSchema = z.enum(AI_MODES);

export const AI_PROVIDERS = ['context_hub', 'managed_context_hub'] as const;
export type AiProviderType = (typeof AI_PROVIDERS)[number];
export const aiProviderTypeSchema = z.enum(AI_PROVIDERS);

export const HUB_CONNECTION_STATUSES = ['unverified', 'ok', 'error'] as const;
export type HubConnectionStatus = (typeof HUB_CONNECTION_STATUSES)[number];
export const hubConnectionStatusSchema = z.enum(HUB_CONNECTION_STATUSES);

export const KNOWLEDGE_DOCUMENT_SOURCES = [
  'docs',
  'notes',
  'standards',
  'api-specs',
  'tickets',
  'crm',
  'email',
  'chat',
  'git',
] as const;
export type KnowledgeDocumentSource = (typeof KNOWLEDGE_DOCUMENT_SOURCES)[number];
export const knowledgeDocumentSourceSchema = z.enum(KNOWLEDGE_DOCUMENT_SOURCES);

export const KNOWLEDGE_DOCUMENT_FORMATS = ['markdown', 'text'] as const;
export type KnowledgeDocumentFormat = (typeof KNOWLEDGE_DOCUMENT_FORMATS)[number];
export const knowledgeDocumentFormatSchema = z.enum(KNOWLEDGE_DOCUMENT_FORMATS);

export const KNOWLEDGE_DOCUMENT_STATUSES = [
  'pending',
  'syncing',
  'synced',
  'error',
  'read_only_plan',
] as const;
export type KnowledgeDocumentStatus = (typeof KNOWLEDGE_DOCUMENT_STATUSES)[number];
export const knowledgeDocumentStatusSchema = z.enum(KNOWLEDGE_DOCUMENT_STATUSES);

export const KNOWLEDGE_SENSITIVITIES = ['public', 'internal', 'confidential'] as const;
export type KnowledgeSensitivity = (typeof KNOWLEDGE_SENSITIVITIES)[number];
export const knowledgeSensitivitySchema = z.enum(KNOWLEDGE_SENSITIVITIES);

export const AI_ANSWER_OUTCOMES = ['sent', 'suggested', 'handoff', 'blocked'] as const;
export type AiAnswerOutcome = (typeof AI_ANSWER_OUTCOMES)[number];
export const aiAnswerOutcomeSchema = z.enum(AI_ANSWER_OUTCOMES);

export const AI_TICKET_STATES = ['none', 'active', 'handoff'] as const;
export type AiTicketState = (typeof AI_TICKET_STATES)[number];
export const aiTicketStateSchema = z.enum(AI_TICKET_STATES);

export const MAX_KNOWLEDGE_DOC_BODY_CHARS = 100_000;
export const MAX_KNOWLEDGE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per docs/21 §1

export const aiGuardrailsSchema = z
  .object({
    max_replies_per_ticket: z.number().int().min(1).max(20).default(5),
    handoff_phrases: z
      .array(z.string().trim().min(1).max(80))
      .max(40)
      .default([
        'human',
        'agent',
        'representative',
        'speak to someone',
        'gặp nhân viên',
        'nhân viên hỗ trợ',
        'tư vấn viên',
        'người thật',
      ]),
    banned_topics: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    signature: z.string().trim().max(160).default('AI assistant'),
    languages: z
      .array(z.enum(['vi', 'en']))
      .min(1)
      .max(2)
      .default(['vi', 'en']),
    min_hits: z.number().int().min(1).max(10).default(1),
    max_output_chars: z.number().int().min(100).max(4000).default(1500),
  })
  .strict();
export type AiGuardrails = z.infer<typeof aiGuardrailsSchema>;

export const updateAiSettingsRequestSchema = z
  .object({
    mode: aiModeSchema.optional(),
    channels: z.array(objectIdSchema).max(100).optional(),
    guardrails: aiGuardrailsSchema.partial().optional(),
  })
  .strict();
export type UpdateAiSettingsRequest = z.infer<typeof updateAiSettingsRequestSchema>;

export const connectHubRequestSchema = z
  .object({
    base_url: z.string().trim().url().max(300).optional(),
    org_id: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .regex(/^[a-zA-Z0-9._-]+$/, 'must be a valid Context Hub organization identifier'),
    api_key: z
      .string()
      .trim()
      .min(12)
      .max(256)
      .refine((v) => v.startsWith('orgk_'), 'Context Hub API key must start with orgk_'),
    mode: z.enum(['byo', 'managed']).default('byo'),
  })
  .strict();
export type ConnectHubRequest = z.infer<typeof connectHubRequestSchema>;

export const aiHubPublicStateSchema = z
  .object({
    base_url: z.string().nullable(),
    org_id: z.string().nullable(),
    key_last4: z.string().nullable(),
    connected: z.boolean(),
    status: hubConnectionStatusSchema,
    last_checked_at: isoDateTimeSchema.nullable(),
    last_error: z.string().nullable(),
    warnings: z.array(z.string()).default([]),
  })
  .strict();
export type AiHubPublicState = z.infer<typeof aiHubPublicStateSchema>;

export const aiSettingsResponseSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    mode: aiModeSchema,
    channels: z.array(objectIdSchema),
    provider: aiProviderTypeSchema,
    hub: aiHubPublicStateSchema,
    guardrails: aiGuardrailsSchema,
    updated_by: objectIdSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type AiSettingsResponse = z.infer<typeof aiSettingsResponseSchema>;

export const createKnowledgeDocumentRequestSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    source: knowledgeDocumentSourceSchema.default('docs'),
    format: knowledgeDocumentFormatSchema.default('markdown'),
    body: z.string().min(1).max(MAX_KNOWLEDGE_DOC_BODY_CHARS),
    language: z.enum(['vi', 'en']).default('vi'),
    sensitivity: knowledgeSensitivitySchema.default('internal'),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    auto_sync: z.boolean().default(true),
  })
  .strict();
export type CreateKnowledgeDocumentRequest = z.infer<typeof createKnowledgeDocumentRequestSchema>;

export const updateKnowledgeDocumentRequestSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    source: knowledgeDocumentSourceSchema.optional(),
    format: knowledgeDocumentFormatSchema.optional(),
    body: z.string().min(1).max(MAX_KNOWLEDGE_DOC_BODY_CHARS).optional(),
    language: z.enum(['vi', 'en']).optional(),
    sensitivity: knowledgeSensitivitySchema.optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    auto_sync: z.boolean().optional(),
  })
  .strict();
export type UpdateKnowledgeDocumentRequest = z.infer<typeof updateKnowledgeDocumentRequestSchema>;

export const knowledgeDocumentDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    title: z.string(),
    source: knowledgeDocumentSourceSchema,
    format: knowledgeDocumentFormatSchema,
    language: z.enum(['vi', 'en']),
    body: z.string().optional(),
    body_hash: z.string(),
    external_id: z.string(),
    hub_document_id: z.string().nullable(),
    hub_job_id: z.string().nullable(),
    status: knowledgeDocumentStatusSchema,
    sensitivity: knowledgeSensitivitySchema,
    tags: z.array(z.string()),
    size_bytes: z.number().int().min(0),
    last_synced_at: isoDateTimeSchema.nullable(),
    error: z.string().nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
    version: z.number().int().min(1),
  })
  .strict();
export type KnowledgeDocumentDto = z.infer<typeof knowledgeDocumentDtoSchema>;

export const testQueryRequestSchema = z
  .object({
    query: z.string().trim().min(2).max(2000),
    limit: z.number().int().min(1).max(20).default(8),
    token_budget: z.number().int().min(256).max(60_000).default(4000),
    language: z.enum(['vi', 'en']).default('vi'),
  })
  .strict();
export type TestQueryRequest = z.infer<typeof testQueryRequestSchema>;

export const aiCitationDtoSchema = z
  .object({
    document_id: z.string(),
    title: z.string(),
    excerpt: z.string().optional(),
    score: z.number().optional(),
  })
  .strict();
export type AiCitationDto = z.infer<typeof aiCitationDtoSchema>;

export const testQueryResponseSchema = z
  .object({
    redacted_query: z.string(),
    answer: z.string().nullable(),
    outcome: aiAnswerOutcomeSchema,
    handoff_reason: z.string().nullable(),
    citations: z.array(aiCitationDtoSchema),
    hits: z.array(
      z
        .object({
          document_id: z.string(),
          title: z.string(),
          snippet: z.string(),
          score: z.number(),
          source: z.string().nullable(),
        })
        .strict(),
    ),
    missing: z.array(z.string()),
    hub_audit_id: z.string().nullable(),
    credits_consumed: z.number().int().min(0),
    latency_ms: z.number().int().min(0),
  })
  .strict();
export type TestQueryResponse = z.infer<typeof testQueryResponseSchema>;

export const aiAnswerLogDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    ticket_id: objectIdSchema.nullable(),
    message_id: z.string(),
    mode: aiModeSchema,
    outcome: aiAnswerOutcomeSchema,
    handoff_reason: z.string().nullable(),
    hub_audit_id: z.string().nullable(),
    answer_preview: z.string().nullable(),
    citations: z.array(aiCitationDtoSchema),
    credits: z.number().int().min(0),
    tokens_in: z.number().int().min(0),
    tokens_out: z.number().int().min(0),
    latency_ms: z.number().int().min(0),
    created_at: isoDateTimeSchema,
  })
  .strict();
export type AiAnswerLogDto = z.infer<typeof aiAnswerLogDtoSchema>;

export const listKnowledgeDocumentsQuerySchema = z
  .object({
    status: knowledgeDocumentStatusSchema.optional(),
    source: knowledgeDocumentSourceSchema.optional(),
  })
  .strict();
export type ListKnowledgeDocumentsQuery = z.infer<typeof listKnowledgeDocumentsQuerySchema>;

export const listAiAnswersQuerySchema = z
  .object({
    outcome: aiAnswerOutcomeSchema.optional(),
    ticket_id: objectIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type ListAiAnswersQuery = z.infer<typeof listAiAnswersQuerySchema>;

export const suggestTicketReplyResponseSchema = z
  .object({
    ticket_id: objectIdSchema,
    draft: z.string().nullable(),
    outcome: aiAnswerOutcomeSchema,
    handoff_reason: z.string().nullable(),
    citations: z.array(aiCitationDtoSchema),
    hub_audit_id: z.string().nullable(),
    credits_consumed: z.number().int().min(0),
    latency_ms: z.number().int().min(0),
  })
  .strict();
export type SuggestTicketReplyResponse = z.infer<typeof suggestTicketReplyResponseSchema>;

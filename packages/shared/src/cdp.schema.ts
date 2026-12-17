import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const CDP_FIELD_TYPES = [
  'text',
  'number',
  'boolean',
  'date',
  'datetime',
  'select',
  'multi_select',
  'phone',
  'email',
  'url',
] as const;
export const cdpFieldTypeSchema = z.enum(CDP_FIELD_TYPES);
export type CdpFieldType = z.infer<typeof cdpFieldTypeSchema>;

export const CDP_NORMALIZERS = [
  'none',
  'phone_vn',
  'email_lower',
  'date_dmy',
  'date_iso',
  'name_vn',
  'number_vnd',
] as const;
export const cdpNormalizerSchema = z.enum(CDP_NORMALIZERS);
export type CdpNormalizer = z.infer<typeof cdpNormalizerSchema>;

export const CDP_CELL_QUALITIES = [
  'valid',
  'fixed_rule',
  'fixed_ai',
  'needs_review',
  'invalid',
] as const;
export const cdpCellQualitySchema = z.enum(CDP_CELL_QUALITIES);
export type CdpCellQuality = z.infer<typeof cdpCellQualitySchema>;

export const CDP_IDENTITY_TYPES = [
  'phone',
  'email',
  'external_id',
  'facebook_psid',
  'zalo_user_id',
  'visitor_id',
] as const;
export const cdpIdentityTypeSchema = z.enum(CDP_IDENTITY_TYPES);
export type CdpIdentityType = z.infer<typeof cdpIdentityTypeSchema>;

export const CDP_CONSENT_CHANNELS = ['email', 'zalo_oa', 'facebook_page', 'sms'] as const;
export const cdpConsentChannelSchema = z.enum(CDP_CONSENT_CHANNELS);
export type CdpConsentChannel = z.infer<typeof cdpConsentChannelSchema>;

export const CDP_CONSENT_PURPOSES = ['marketing', 'transactional', 'support'] as const;
export const cdpConsentPurposeSchema = z.enum(CDP_CONSENT_PURPOSES);
export type CdpConsentPurpose = z.infer<typeof cdpConsentPurposeSchema>;

export const CDP_CONSENT_STATUSES = ['opted_in', 'opted_out', 'unknown'] as const;
export const cdpConsentStatusSchema = z.enum(CDP_CONSENT_STATUSES);
export type CdpConsentStatus = z.infer<typeof cdpConsentStatusSchema>;

export const CDP_DUPLICATE_POLICIES = ['skip', 'update_empty', 'overwrite', 'merge'] as const;
export const cdpDuplicatePolicySchema = z.enum(CDP_DUPLICATE_POLICIES);
export type CdpDuplicatePolicy = z.infer<typeof cdpDuplicatePolicySchema>;

export const CDP_IMPORT_STATUSES = [
  'uploaded',
  'mapped',
  'dry_run_ready',
  'running',
  'completed',
  'failed',
  'rolled_back',
] as const;
export const cdpImportStatusSchema = z.enum(CDP_IMPORT_STATUSES);
export type CdpImportStatus = z.infer<typeof cdpImportStatusSchema>;

export const createCdpFieldRequestSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/, 'must be snake_case'),
    label: z.string().trim().min(1).max(120),
    type: cdpFieldTypeSchema,
    options: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
    is_identifier: z.boolean().default(false),
    is_pii: z.boolean().default(false),
    is_filterable: z.boolean().default(false),
    required: z.boolean().default(false),
    normalizer: cdpNormalizerSchema.default('none'),
  })
  .strict();
export type CreateCdpFieldRequest = z.infer<typeof createCdpFieldRequestSchema>;

export const updateCdpFieldRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    options: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    is_filterable: z.boolean().optional(),
    required: z.boolean().optional(),
  })
  .strict();
export type UpdateCdpFieldRequest = z.infer<typeof updateCdpFieldRequestSchema>;

export const cdpFieldDtoSchema = z
  .object({
    id: objectIdSchema,
    workspace_id: objectIdSchema,
    key: z.string(),
    label: z.string(),
    type: cdpFieldTypeSchema,
    options: z.array(z.string()),
    is_identifier: z.boolean(),
    is_pii: z.boolean(),
    is_filterable: z.boolean(),
    required: z.boolean(),
    normalizer: cdpNormalizerSchema,
    deleted_at: isoDateTimeSchema.nullable(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();
export type CdpFieldDto = z.infer<typeof cdpFieldDtoSchema>;

export const createImportBatchRequestSchema = z
  .object({
    filename: z.string().trim().min(1).max(200),
    csv_text: z.string().min(1).max(5_000_000).optional(),
    rows: z.array(z.record(z.string(), z.unknown())).max(10_000).optional(),
    sheet_name: z.string().trim().max(100).default('Sheet1'),
    header_row_index: z.number().int().min(0).max(20).default(0),
    delimiter: z.enum([',', ';', '\t']).optional(),
  })
  .strict();
export type CreateImportBatchRequest = z.infer<typeof createImportBatchRequestSchema>;

export const updateImportMappingRequestSchema = z
  .object({
    mapping: z.record(z.string().min(1), z.string().min(1).nullable()),
    duplicate_policy: cdpDuplicatePolicySchema.default('merge'),
    default_consent_status: cdpConsentStatusSchema.default('unknown'),
    default_consent_evidence: z.string().trim().max(300).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    enable_ai_repair: z.boolean().default(false),
  })
  .strict();
export type UpdateImportMappingRequest = z.infer<typeof updateImportMappingRequestSchema>;

export const resolveReviewItemRequestSchema = z
  .object({
    field_key: z.string().trim().min(1).max(64),
    action: z.enum(['approve', 'override', 'reject']),
    override_value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  })
  .strict();
export type ResolveReviewItemRequest = z.infer<typeof resolveReviewItemRequestSchema>;

export const upsertConsentRequestSchema = z
  .object({
    channel: cdpConsentChannelSchema,
    purpose: cdpConsentPurposeSchema,
    status: cdpConsentStatusSchema,
    source: z.string().trim().min(1).max(100).default('manual'),
    evidence: z.string().trim().max(500).optional(),
  })
  .strict();
export type UpsertConsentRequest = z.infer<typeof upsertConsentRequestSchema>;

export const mergeCustomersRequestSchema = z
  .object({
    primary_customer_id: objectIdSchema,
    secondary_customer_id: objectIdSchema,
  })
  .strict();
export type MergeCustomersRequest = z.infer<typeof mergeCustomersRequestSchema>;

export const segmentConditionOperatorSchema = z.enum([
  'eq',
  'neq',
  'contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'exists',
  'has_tag',
  'consent_opted_in',
]);
export type SegmentConditionOperator = z.infer<typeof segmentConditionOperatorSchema>;

export const segmentConditionSchema = z
  .object({
    field: z.string().trim().min(1).max(80),
    op: segmentConditionOperatorSchema,
    value: z.unknown().optional(),
  })
  .strict();
export type SegmentCondition = z.infer<typeof segmentConditionSchema>;

export const createSegmentRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(400).optional(),
    mode: z.enum(['dynamic', 'static']).default('dynamic'),
    match: z.enum(['all', 'any']).default('all'),
    conditions: z.array(segmentConditionSchema).max(30).default([]),
  })
  .strict();
export type CreateSegmentRequest = z.infer<typeof createSegmentRequestSchema>;

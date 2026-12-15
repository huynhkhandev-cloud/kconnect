import { z } from 'zod';
import { safeRecordMapSchema } from './channels.schema';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const CATEGORY_MAX_DEPTH = 3;
export const MAX_TAGS_PER_TICKET = 20;

export const CUSTOM_FIELD_ENTITIES = ['contact', 'ticket'] as const;
export type CustomFieldEntityType = (typeof CUSTOM_FIELD_ENTITIES)[number];

export const CUSTOM_FIELD_TYPES = [
  'text',
  'number',
  'select',
  'multi_select',
  'date',
  'boolean',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_KEY_REGEX = /^[a-z][a-z0-9_]{0,63}$/;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function slugifyLabel(input: string): string {
  const normalized = input
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.slice(0, 80) || 'item';
}

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(SLUG_REGEX, 'slug must be lowercase alphanumeric with hyphens');

export const categoryIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const listCategoriesQuerySchema = z
  .object({
    include_inactive: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((val) => val === true || val === 'true')
      .optional(),
  })
  .strict();

export const createCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: slugSchema.optional(),
    parent_id: objectIdSchema.nullable().optional(),
    default_team_id: objectIdSchema.nullable().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const updateCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    slug: slugSchema.optional(),
    parent_id: objectIdSchema.nullable().optional(),
    default_team_id: objectIdSchema.nullable().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const reorderCategoryItemSchema = z
  .object({
    id: objectIdSchema,
    parent_id: objectIdSchema.nullable(),
    position: z.number().int().min(0).max(10_000),
  })
  .strict();

export const reorderCategoriesRequestSchema = z
  .object({
    items: z.array(reorderCategoryItemSchema).min(1).max(500),
  })
  .strict();

export const categoryResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    slug: z.string(),
    parent_id: objectIdSchema.nullable(),
    depth: z.number().int().min(1).max(CATEGORY_MAX_DEPTH),
    default_team_id: objectIdSchema.nullable(),
    position: z.number().int().min(0),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export const tagIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const listTagsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    include_inactive: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((val) => val === true || val === 'true')
      .optional(),
  })
  .strict();

export const createTagRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    slug: slugSchema.optional(),
    color: z
      .string()
      .trim()
      .regex(HEX_COLOR_REGEX, 'color must be a 6-digit hex code like #6366f1')
      .optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const updateTagRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    slug: slugSchema.optional(),
    color: z
      .string()
      .trim()
      .regex(HEX_COLOR_REGEX, 'color must be a 6-digit hex code like #6366f1')
      .optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const tagResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    slug: z.string(),
    color: z.string(),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export const customFieldEntitySchema = z.enum(CUSTOM_FIELD_ENTITIES);
export const customFieldTypeSchema = z.enum(CUSTOM_FIELD_TYPES);

export const customFieldKeySchema = z
  .string()
  .trim()
  .regex(
    CUSTOM_FIELD_KEY_REGEX,
    'key must match ^[a-z][a-z0-9_]{0,63}$ (lowercase snake_case starting with a letter)',
  )
  .refine((k) => !FORBIDDEN_MAP_KEYS.has(k), 'Reserved key is not allowed');

export const customFieldIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const listCustomFieldsQuerySchema = z
  .object({
    entity: customFieldEntitySchema.optional(),
    include_inactive: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((val) => val === true || val === 'true')
      .optional(),
  })
  .strict();

export const createCustomFieldRequestSchema = z
  .object({
    entity: customFieldEntitySchema,
    key: customFieldKeySchema,
    label: z.string().trim().min(1).max(100),
    type: customFieldTypeSchema,
    options: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
    is_required: z.boolean().default(false),
    is_required_on_resolve: z.boolean().default(false),
    position: z.number().int().min(0).max(10_000).default(0),
    is_active: z.boolean().default(true),
  })
  .strict()
  .superRefine((data, ctx) => {
    if ((data.type === 'select' || data.type === 'multi_select') && data.options.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: 'select and multi_select fields require at least one option',
      });
    }
    if (data.entity === 'contact' && data.is_required_on_resolve) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['is_required_on_resolve'],
        message: 'is_required_on_resolve is only supported on ticket custom fields',
      });
    }
  });

export const updateCustomFieldRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(100).optional(),
    options: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    is_required: z.boolean().optional(),
    is_required_on_resolve: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const customFieldDefinitionResponseSchema = z
  .object({
    id: objectIdSchema,
    entity: customFieldEntitySchema,
    key: z.string(),
    label: z.string(),
    type: customFieldTypeSchema,
    options: z.array(z.string()),
    is_required: z.boolean(),
    is_required_on_resolve: z.boolean(),
    position: z.number().int().min(0),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export const updateAppSettingRequestSchema = z
  .object({
    value: z.unknown(),
  })
  .strict();

export const appSettingKeyParamSchema = z
  .object({
    key: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'key must be dotted snake_case'),
  })
  .strict();

export const appSettingResponseSchema = z
  .object({
    key: z.string(),
    value: z.unknown(),
    updated_by: objectIdSchema.nullable(),
    updated_at: isoDateTimeSchema,
  })
  .strict();

export interface CustomFieldValidationSpec {
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  isRequired: boolean;
  isRequiredOnResolve: boolean;
  isActive: boolean;
}

export interface CustomFieldValidationIssue {
  field: string;
  issue: string;
}

export interface CustomFieldValidationOptions {
  mode: 'create' | 'update' | 'resolve';
  touchedKeys?: readonly string[];
  stripUnknownKeys?: boolean;
}

function isEmptyFieldValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'string') {
    return value.trim().length === 0;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return false;
}

function validateTypedValue(spec: CustomFieldValidationSpec, value: unknown): string | null {
  switch (spec.type) {
    case 'text':
      if (typeof value !== 'string' || value.length > 5_000) {
        return 'must be a string of at most 5000 characters';
      }
      return null;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return 'must be a finite number';
      }
      return null;
    case 'boolean':
      if (typeof value !== 'boolean') {
        return 'must be a boolean';
      }
      return null;
    case 'date': {
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        return 'must be a valid ISO date string';
      }
      return null;
    }
    case 'select':
      if (typeof value !== 'string' || !spec.options.includes(value)) {
        return `must be one of: ${spec.options.join(', ')}`;
      }
      return null;
    case 'multi_select':
      if (
        !Array.isArray(value) ||
        value.some((entry) => typeof entry !== 'string' || !spec.options.includes(entry))
      ) {
        return `must be an array of allowed options: ${spec.options.join(', ')}`;
      }
      return null;
  }
}

/**
 * Validates custom_fields opaque maps without transforming keys (FR-CLS-004).
 */
export function validateCustomFieldValues(
  definitions: readonly CustomFieldValidationSpec[],
  values: Record<string, unknown>,
  options: CustomFieldValidationOptions,
):
  | { valid: true; sanitized: Record<string, unknown> }
  | { valid: false; issues: CustomFieldValidationIssue[] } {
  const safeParse = safeRecordMapSchema.safeParse(values);
  if (!safeParse.success) {
    return {
      valid: false,
      issues: safeParse.error.issues.map((issue) => ({
        field: `custom_fields${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`,
        issue: issue.message,
      })),
    };
  }

  const activeDefs = definitions.filter((def) => def.isActive);
  const defByKey = new Map(activeDefs.map((def) => [def.key, def]));
  const touchedSet = options.touchedKeys ? new Set(options.touchedKeys) : null;
  const issues: CustomFieldValidationIssue[] = [];

  for (const def of activeDefs) {
    const rawValue = values[def.key];
    const empty = isEmptyFieldValue(rawValue);

    if (empty) {
      const requiredNow =
        (options.mode === 'create' && def.isRequired) ||
        (options.mode === 'update' && def.isRequired && (!touchedSet || touchedSet.has(def.key))) ||
        (options.mode === 'resolve' && (def.isRequired || def.isRequiredOnResolve));
      if (requiredNow) {
        issues.push({
          field: `custom_fields.${def.key}`,
          issue:
            options.mode === 'resolve' && def.isRequiredOnResolve && !def.isRequired
              ? `${def.label} is required before resolving the ticket`
              : `${def.label} is required`,
        });
      }
      continue;
    }

    const typeError = validateTypedValue(def, rawValue);
    if (typeError) {
      issues.push({
        field: `custom_fields.${def.key}`,
        issue: typeError,
      });
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  if (options.stripUnknownKeys && activeDefs.length > 0) {
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(values)) {
      if (defByKey.has(key)) {
        sanitized[key] = val;
      }
    }
    return { valid: true, sanitized };
  }

  // Opaque map keys are preserved verbatim, never transformed.
  return { valid: true, sanitized: { ...values } };
}

export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
export type CreateCategoryRequest = z.infer<typeof createCategoryRequestSchema>;
export type UpdateCategoryRequest = z.infer<typeof updateCategoryRequestSchema>;
export type ReorderCategoriesRequest = z.infer<typeof reorderCategoriesRequestSchema>;
export type CategoryResponse = z.infer<typeof categoryResponseSchema>;
export type ListTagsQuery = z.infer<typeof listTagsQuerySchema>;
export type CreateTagRequest = z.infer<typeof createTagRequestSchema>;
export type UpdateTagRequest = z.infer<typeof updateTagRequestSchema>;
export type TagResponse = z.infer<typeof tagResponseSchema>;
export type ListCustomFieldsQuery = z.infer<typeof listCustomFieldsQuerySchema>;
export type CreateCustomFieldRequest = z.infer<typeof createCustomFieldRequestSchema>;
export type UpdateCustomFieldRequest = z.infer<typeof updateCustomFieldRequestSchema>;
export type CustomFieldDefinitionResponse = z.infer<typeof customFieldDefinitionResponseSchema>;
export type UpdateAppSettingRequest = z.infer<typeof updateAppSettingRequestSchema>;
export type AppSettingResponse = z.infer<typeof appSettingResponseSchema>;

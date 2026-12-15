import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

export const CANNED_RESPONSE_SCOPES = ['global', 'team', 'personal'] as const;
export type CannedResponseScope = (typeof CANNED_RESPONSE_SCOPES)[number];

export const CANNED_SHORTCUT_REGEX = /^[a-zA-Z0-9_-]{1,50}$/;

export const createCannedResponseRequestSchema = z
  .object({
    shortcut: z
      .string()
      .trim()
      .regex(
        CANNED_SHORTCUT_REGEX,
        'Shortcut must be 1-50 alphanumeric, dash, or underscore characters',
      )
      .transform((v) => v.toLowerCase()),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(5000),
    scope: z.enum(CANNED_RESPONSE_SCOPES),
    team_id: objectIdSchema.nullable().optional(),
    is_active: z.boolean().default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.scope === 'team' && !val.team_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team_id'],
        message: 'team_id is required when scope is team',
      });
    }
    if (val.scope !== 'team' && val.team_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team_id'],
        message: 'team_id is only allowed when scope is team',
      });
    }
  });

export type CreateCannedResponseRequest = z.infer<typeof createCannedResponseRequestSchema>;

export const updateCannedResponseRequestSchema = z
  .object({
    shortcut: z
      .string()
      .trim()
      .regex(
        CANNED_SHORTCUT_REGEX,
        'Shortcut must be 1-50 alphanumeric, dash, or underscore characters',
      )
      .transform((v) => v.toLowerCase())
      .optional(),
    title: z.string().trim().min(1).max(120).optional(),
    content: z.string().trim().min(1).max(5000).optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export type UpdateCannedResponseRequest = z.infer<typeof updateCannedResponseRequestSchema>;

export const listCannedResponsesQuerySchema = z
  .object({
    scope: z.enum(CANNED_RESPONSE_SCOPES).optional(),
    team_id: objectIdSchema.optional(),
    q: z.string().trim().max(100).optional(),
    include_inactive: z
      .preprocess(
        (v) => (v === 'true' || v === true ? true : v === 'false' || v === false ? false : v),
        z.boolean(),
      )
      .optional(),
  })
  .strict();

export type ListCannedResponsesQuery = z.infer<typeof listCannedResponsesQuerySchema>;

export const cannedResponseIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export type CannedResponseIdParam = z.infer<typeof cannedResponseIdParamSchema>;

export const cannedResponseSchema = z
  .object({
    id: objectIdSchema,
    shortcut: z.string(),
    title: z.string(),
    content: z.string(),
    scope: z.enum(CANNED_RESPONSE_SCOPES),
    team_id: objectIdSchema.nullable(),
    owner_id: objectIdSchema.nullable(),
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type CannedResponseDto = z.infer<typeof cannedResponseSchema>;

export interface CannedTemplateContext {
  contact?: {
    name?: string | null;
    email?: string | null;
  };
  agent?: {
    name?: string | null;
  };
  ticket?: {
    code?: string | null;
  };
}

const WHITELISTED_PLACEHOLDERS: Readonly<
  Record<string, (ctx: CannedTemplateContext) => string | null | undefined>
> = {
  'contact.name': (ctx) => ctx.contact?.name,
  'contact.email': (ctx) => ctx.contact?.email,
  'agent.name': (ctx) => ctx.agent?.name,
  'ticket.code': (ctx) => ctx.ticket?.code,
};

function escapeHtmlValue(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Replaces ONLY whitelisted `{{variable}}` placeholders (docs/11-security.md §4, T1.10.2).
 * Unknown placeholders are left untouched; values are escaped when `escapeHtml` is enabled.
 */
export function renderCannedTemplate(
  template: string,
  context: CannedTemplateContext,
  options?: { escapeHtml?: boolean },
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(WHITELISTED_PLACEHOLDERS, key)) {
      return match;
    }
    const resolver = WHITELISTED_PLACEHOLDERS[key];
    const resolved = resolver ? resolver(context) : undefined;
    if (resolved === undefined || resolved === null) {
      return '';
    }
    return options?.escapeHtml ? escapeHtmlValue(resolved) : resolved;
  });
}

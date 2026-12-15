import { z } from 'zod';
import { channelTypeSchema, supportedLocaleSchema } from './enums.constants';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';

const DISALLOWED_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasSafeMapKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every((item) => hasSafeMapKeys(item, depth + 1));
  }
  return Object.entries(value as Record<string, unknown>).every(
    ([key, nested]) =>
      !key.startsWith('$') &&
      !key.includes('.') &&
      !DISALLOWED_MAP_KEYS.has(key) &&
      hasSafeMapKeys(nested, depth + 1),
  );
}

export function isValidExactOrigin(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    // Must be an exact origin (no path, query, fragment, or trailing slash)
    return parsed.origin === trimmed.toLowerCase();
  } catch {
    return false;
  }
}

export const exactOriginSchema = z.string().trim().refine(isValidExactOrigin, {
  message:
    'must be an exact http(s) origin without wildcards or path (e.g. https://shop.example.com)',
});

export const safeRecordMapSchema = z
  .record(z.string(), z.unknown())
  .refine((obj) => hasSafeMapKeys(obj), {
    message: 'map keys must not start with "$", contain ".", or use reserved prototype keys',
  });

const optionalBooleanQuerySchema = z.preprocess((value) => {
  if (value === 'true' || value === true) {
    return true;
  }
  if (value === 'false' || value === false) {
    return false;
  }
  return value;
}, z.boolean());

export const listChannelsQuerySchema = z
  .object({
    type: channelTypeSchema.optional(),
    is_active: optionalBooleanQuerySchema.optional(),
  })
  .strict();

export type ListChannelsQuery = z.infer<typeof listChannelsQuerySchema>;

export const widgetPositionSchema = z.enum(['left', 'right']);
export type WidgetPosition = z.infer<typeof widgetPositionSchema>;

export const preChatFieldSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/, 'field key must be snake_case'),
    label: z.string().trim().min(1).max(120),
    type: z.enum(['text', 'email', 'select', 'textarea']).default('text'),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  })
  .strict();

export const preChatFormSettingsSchema = z
  .object({
    is_enabled: z.boolean().default(false),
    fields: z.array(preChatFieldSchema).max(10).default([]),
    topic_category_map: z.record(z.string().trim().min(1).max(100), objectIdSchema).optional(),
  })
  .strict();

export const proactiveTriggerRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(120),
    is_active: z.boolean().default(true),
    message: z.string().trim().min(1).max(500),
    url_contains: z.string().trim().min(1).max(200).optional(),
    delay_seconds: z.number().int().min(0).max(600).default(5),
    returning_visitor_only: z.boolean().default(false),
    max_impressions_per_visitor: z.number().int().min(1).max(10).default(1),
    cooldown_minutes: z.number().int().min(1).max(43_200).default(1440),
  })
  .strict();

export type ProactiveTriggerRule = z.infer<typeof proactiveTriggerRuleSchema>;

export const widgetSettingsSchema = z
  .object({
    primary_color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'must be a 6-digit hex color like #1d4ed8')
      .default('#1d4ed8'),
    greeting: z.string().trim().min(1).max(500).default('Hi! How can we help you today?'),
    offline_message: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .default('We are currently offline. Leave your email and we will get back to you.'),
    position: widgetPositionSchema.default('right'),
    locale_default: supportedLocaleSchema.default('vi'),
    show_agent_avatars: z.boolean().default(true),
    pre_chat_form: preChatFormSettingsSchema.default({ is_enabled: false, fields: [] }),
    proactive_triggers: z.array(proactiveTriggerRuleSchema).max(20).optional(),
  })
  .strict();

export type WidgetSettings = z.infer<typeof widgetSettingsSchema>;

export const widgetSettingsPatchSchema = z
  .object({
    primary_color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'must be a 6-digit hex color like #1d4ed8')
      .optional(),
    greeting: z.string().trim().min(1).max(500).optional(),
    offline_message: z.string().trim().min(1).max(500).optional(),
    position: widgetPositionSchema.optional(),
    locale_default: supportedLocaleSchema.optional(),
    show_agent_avatars: z.boolean().optional(),
    pre_chat_form: preChatFormSettingsSchema.optional(),
    proactive_triggers: z.array(proactiveTriggerRuleSchema).max(20).optional(),
  })
  .strict();

export const createChannelRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    type: channelTypeSchema.default('web_chat'),
    allowed_origins: z.array(exactOriginSchema).max(50).default([]),
    is_identity_verification_required: z.boolean().default(false),
    requires_consent: z.boolean().default(false),
    default_team_id: objectIdSchema.nullable().default(null),
    business_hours_id: objectIdSchema.nullable().default(null),
    widget_settings: widgetSettingsPatchSchema.optional(),
    config: safeRecordMapSchema.optional(),
    is_active: z.boolean().default(true),
  })
  .strict()
  .refine((data) => data.type !== 'web_chat' || data.allowed_origins.length >= 1, {
    message: 'web_chat channels require at least one exact allowed origin',
    path: ['allowed_origins'],
  });

export type CreateChannelRequest = z.infer<typeof createChannelRequestSchema>;

export const updateChannelRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    allowed_origins: z.array(exactOriginSchema).min(1).max(50).optional(),
    is_identity_verification_required: z.boolean().optional(),
    requires_consent: z.boolean().optional(),
    default_team_id: objectIdSchema.nullable().optional(),
    business_hours_id: objectIdSchema.nullable().optional(),
    widget_settings: widgetSettingsPatchSchema.optional(),
    config: safeRecordMapSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export type UpdateChannelRequest = z.infer<typeof updateChannelRequestSchema>;

export const channelResponseSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    type: channelTypeSchema,
    public_token: z.string(),
    has_identity_secret: z.boolean(),
    allowed_origins: z.array(z.string()),
    is_identity_verification_required: z.boolean(),
    requires_consent: z.boolean(),
    default_team_id: objectIdSchema.nullable(),
    business_hours_id: objectIdSchema.nullable(),
    widget_settings: widgetSettingsSchema,
    is_active: z.boolean(),
    created_at: isoDateTimeSchema,
    updated_at: isoDateTimeSchema,
  })
  .strict();

export type ChannelResponse = z.infer<typeof channelResponseSchema>;

export const rotateChannelTokenResponseSchema = z
  .object({
    id: objectIdSchema,
    public_token: z.string(),
  })
  .strict();

export type RotateChannelTokenResponse = z.infer<typeof rotateChannelTokenResponseSchema>;

export const rotateIdentitySecretResponseSchema = z
  .object({
    id: objectIdSchema,
    identity_secret: z.string(),
  })
  .strict();

export type RotateIdentitySecretResponse = z.infer<typeof rotateIdentitySecretResponseSchema>;

export const channelEmbedSnippetResponseSchema = z
  .object({
    channel_id: objectIdSchema,
    public_token: z.string(),
    script_url: z.string().url(),
    snippet: z.string(),
  })
  .strict();

export type ChannelEmbedSnippetResponse = z.infer<typeof channelEmbedSnippetResponseSchema>;

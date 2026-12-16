import type { ChannelType, WidgetSettings } from '@kconnect/shared';

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  primary_color: '#1d4ed8',
  greeting: 'Hi! How can we help you today?',
  offline_message: 'We are currently offline. Leave your email and we will get back to you.',
  position: 'right',
  locale_default: 'vi',
  show_agent_avatars: true,
  pre_chat_form: {
    is_enabled: false,
    fields: [],
  },
  proactive_triggers: [],
};

export interface ChannelEntity {
  workspaceId?: string;
  id: string;
  name: string;
  type: ChannelType;
  publicToken: string;
  identitySecretEncrypted: string | null;
  allowedOrigins: string[];
  isIdentityVerificationRequired: boolean;
  requiresConsent: boolean;
  defaultTeamId: string | null;
  businessHoursId: string | null;
  widgetSettings: WidgetSettings;
  config: Record<string, unknown>;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateChannelRecordInput {
  name: string;
  type: ChannelType;
  publicToken: string;
  identitySecretEncrypted: string | null;
  allowedOrigins: string[];
  isIdentityVerificationRequired: boolean;
  requiresConsent: boolean;
  defaultTeamId: string | null;
  businessHoursId: string | null;
  widgetSettings: WidgetSettings;
  config: Record<string, unknown>;
  isActive: boolean;
}

export interface UpdateChannelRecordInput {
  name?: string;
  allowedOrigins?: string[];
  isIdentityVerificationRequired?: boolean;
  requiresConsent?: boolean;
  defaultTeamId?: string | null;
  businessHoursId?: string | null;
  widgetSettings?: WidgetSettings;
  config?: Record<string, unknown>;
  isActive?: boolean;
}

export interface ListChannelsFilter {
  type?: ChannelType;
  isActive?: boolean;
}

export function normalizeAllowedOrigins(origins: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of origins) {
    const exact = new URL(raw.trim()).origin.toLowerCase();
    if (!seen.has(exact)) {
      seen.add(exact);
      normalized.push(exact);
    }
  }
  return normalized;
}

export function isOriginAllowedForChannel(
  channel: Pick<ChannelEntity, 'allowedOrigins'>,
  origin: string | undefined | null,
): boolean {
  if (!origin) {
    return false;
  }
  try {
    const normalized = new URL(origin.trim()).origin.toLowerCase();
    return channel.allowedOrigins.some((allowed) => allowed.toLowerCase() === normalized);
  } catch {
    return false;
  }
}

export function mergeWidgetSettings(
  base: WidgetSettings,
  patch?: Partial<WidgetSettings>,
): WidgetSettings {
  if (!patch) {
    return {
      ...base,
      pre_chat_form: {
        is_enabled: base.pre_chat_form.is_enabled,
        fields: [...base.pre_chat_form.fields],
        ...(base.pre_chat_form.topic_category_map
          ? { topic_category_map: { ...base.pre_chat_form.topic_category_map } }
          : {}),
      },
      proactive_triggers: [...(base.proactive_triggers ?? [])],
    };
  }
  return {
    primary_color: patch.primary_color ?? base.primary_color,
    greeting: patch.greeting ?? base.greeting,
    offline_message: patch.offline_message ?? base.offline_message,
    position: patch.position ?? base.position,
    locale_default: patch.locale_default ?? base.locale_default,
    show_agent_avatars: patch.show_agent_avatars ?? base.show_agent_avatars,
    pre_chat_form: patch.pre_chat_form
      ? {
          is_enabled: patch.pre_chat_form.is_enabled,
          fields: [...patch.pre_chat_form.fields],
          ...(patch.pre_chat_form.topic_category_map
            ? { topic_category_map: { ...patch.pre_chat_form.topic_category_map } }
            : {}),
        }
      : {
          is_enabled: base.pre_chat_form.is_enabled,
          fields: [...base.pre_chat_form.fields],
          ...(base.pre_chat_form.topic_category_map
            ? { topic_category_map: { ...base.pre_chat_form.topic_category_map } }
            : {}),
        },
    proactive_triggers:
      patch.proactive_triggers !== undefined
        ? patch.proactive_triggers.map((t) => ({ ...t }))
        : [...(base.proactive_triggers ?? [])],
  };
}

/**
 * FR-CLS-003: maps a pre-chat topic selection to a ticket category_id before routing runs.
 */
export function resolvePreChatTopicCategoryId(
  channel: Pick<ChannelEntity, 'widgetSettings'>,
  topic?: string | null,
  explicitCategoryId?: string | null,
): string | null {
  const map = channel.widgetSettings.pre_chat_form.topic_category_map;
  if (topic && map) {
    const trimmed = topic.trim();
    if (trimmed && map[trimmed]) {
      return map[trimmed];
    }
    const lower = trimmed.toLowerCase();
    for (const [key, catId] of Object.entries(map)) {
      if (key.trim().toLowerCase() === lower) {
        return catId;
      }
    }
  }
  if (explicitCategoryId) {
    return explicitCategoryId;
  }
  return null;
}

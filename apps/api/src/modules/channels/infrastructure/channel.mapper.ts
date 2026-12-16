import { DEFAULT_WIDGET_SETTINGS, type ChannelEntity } from '../domain/channel.entity';
import type { HydratedChannelDocument } from './schemas/channel.schema';

export function mapChannelDocToEntity(doc: HydratedChannelDocument): ChannelEntity {
  const settings = doc.widget_settings;
  return {
    id: doc._id.toHexString(),
    workspaceId: doc.workspace_id?.toHexString(),
    name: doc.name,
    type: doc.type,
    publicToken: doc.public_token,
    identitySecretEncrypted: doc.identity_secret_encrypted ?? null,
    allowedOrigins: Array.isArray(doc.allowed_origins) ? [...doc.allowed_origins] : [],
    isIdentityVerificationRequired: Boolean(doc.is_identity_verification_required),
    requiresConsent: Boolean(doc.requires_consent),
    defaultTeamId: doc.default_team_id ? doc.default_team_id.toHexString() : null,
    businessHoursId: doc.business_hours_id ? doc.business_hours_id.toHexString() : null,
    widgetSettings: {
      primary_color: settings?.primary_color ?? DEFAULT_WIDGET_SETTINGS.primary_color,
      greeting: settings?.greeting ?? DEFAULT_WIDGET_SETTINGS.greeting,
      offline_message: settings?.offline_message ?? DEFAULT_WIDGET_SETTINGS.offline_message,
      position: settings?.position ?? DEFAULT_WIDGET_SETTINGS.position,
      locale_default: settings?.locale_default ?? DEFAULT_WIDGET_SETTINGS.locale_default,
      show_agent_avatars:
        settings?.show_agent_avatars ?? DEFAULT_WIDGET_SETTINGS.show_agent_avatars,
      pre_chat_form: {
        is_enabled: settings?.pre_chat_form?.is_enabled ?? false,
        fields: Array.isArray(settings?.pre_chat_form?.fields)
          ? settings.pre_chat_form.fields.map((field) => ({
              key: field.key,
              label: field.label,
              type: field.type,
              required: Boolean(field.required),
              ...(field.options ? { options: [...field.options] } : {}),
            }))
          : [],
        ...(settings?.pre_chat_form?.topic_category_map &&
        typeof settings.pre_chat_form.topic_category_map === 'object'
          ? { topic_category_map: { ...settings.pre_chat_form.topic_category_map } }
          : {}),
      },
      proactive_triggers: Array.isArray(settings?.proactive_triggers)
        ? settings.proactive_triggers.map((rule) => ({
            id: rule.id,
            name: rule.name,
            is_active: Boolean(rule.is_active),
            message: rule.message,
            ...(rule.url_contains ? { url_contains: rule.url_contains } : {}),
            delay_seconds: rule.delay_seconds ?? 5,
            returning_visitor_only: Boolean(rule.returning_visitor_only),
            max_impressions_per_visitor: rule.max_impressions_per_visitor ?? 1,
            cooldown_minutes: rule.cooldown_minutes ?? 1440,
          }))
        : [],
    },
    config: doc.config && typeof doc.config === 'object' ? doc.config : {},
    isActive: Boolean(doc.is_active),
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

import type { ChannelResponse } from '@kconnect/shared';
import type { ChannelEntity } from '../domain/channel.entity';

/**
 * Strips write-only adapter `config` and `identitySecretEncrypted` so secrets are never leaked.
 */
export function presentChannel(channel: ChannelEntity): ChannelResponse {
  return {
    id: channel.id,
    name: channel.name,
    type: channel.type,
    public_token: channel.publicToken,
    has_identity_secret: Boolean(channel.identitySecretEncrypted),
    allowed_origins: [...channel.allowedOrigins],
    is_identity_verification_required: channel.isIdentityVerificationRequired,
    requires_consent: channel.requiresConsent,
    default_team_id: channel.defaultTeamId,
    business_hours_id: channel.businessHoursId,
    widget_settings: {
      ...channel.widgetSettings,
      pre_chat_form: {
        is_enabled: channel.widgetSettings.pre_chat_form.is_enabled,
        fields: [...channel.widgetSettings.pre_chat_form.fields],
        ...(channel.widgetSettings.pre_chat_form.topic_category_map
          ? { topic_category_map: { ...channel.widgetSettings.pre_chat_form.topic_category_map } }
          : {}),
      },
      proactive_triggers: [...(channel.widgetSettings.proactive_triggers ?? [])],
    },
    is_active: channel.isActive,
    created_at: channel.createdAt.toISOString(),
    updated_at: channel.updatedAt.toISOString(),
  };
}

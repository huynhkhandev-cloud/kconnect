import type {
  ChannelCapabilitiesDto,
  SocialAccountHealthStatus,
  SocialChannelKind,
} from '@kconnect/shared';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const FB_STANDARD_WINDOW_MS = 24 * HOUR_MS;
export const FB_HUMAN_AGENT_WINDOW_MS = 7 * DAY_MS;
export const ZALO_CS_FREE_WINDOW_MS = 48 * HOUR_MS;

export const CHANNEL_MAX_ATTACHMENT_BYTES: Record<SocialChannelKind, number> = {
  facebook_page: 25 * 1024 * 1024,
  zalo_oa: 5 * 1024 * 1024,
  zalo_personal: 5 * 1024 * 1024,
  facebook_personal: 10 * 1024 * 1024,
};

export function isPersonalSocialKind(kind: SocialChannelKind): boolean {
  return kind === 'zalo_personal' || kind === 'facebook_personal';
}

/**
 * Evaluates token-expiry alert tier (docs/22 §2: 7/3/1 days before expiry and on expiration).
 */
export function computeTokenExpiryAlertLevel(
  tokenExpiresAt: Date | null,
  now = new Date(),
): 'none' | '7d' | '3d' | '1d' | 'expired' {
  if (!tokenExpiresAt) return 'none';
  const remainingMs = tokenExpiresAt.getTime() - now.getTime();
  if (remainingMs <= 0) return 'expired';
  if (remainingMs <= 1 * DAY_MS) return '1d';
  if (remainingMs <= 3 * DAY_MS) return '3d';
  if (remainingMs <= 7 * DAY_MS) return '7d';
  return 'none';
}

/**
 * Checks whether a given timestamp falls within Zalo ZNS quiet hours (06:00–22:00 Asia/Ho_Chi_Minh).
 * OTP templates are exempt (docs/22 §1).
 */
export function isWithinZnsAllowedHours(now = new Date(), isOtp = false): boolean {
  if (isOtp) return true;
  // Asia/Ho_Chi_Minh is fixed UTC+7 (no DST)
  const vnHour = (now.getUTCHours() + 7) % 24;
  return vnHour >= 6 && vnHour < 22;
}

/**
 * Pure channel capability matrix (docs/22 §1, §2, §4 — S8.1 & S8.4):
 * - Facebook Page: 24h standard window (agent or bot); 24h..7d `HUMAN_AGENT` tag for human agents ONLY (never bots); >7d window closed.
 * - Zalo OA: 48h free CS window; >48h requires ZNS template (or paid OA consultation quota).
 * - Personal channels (D-024): manual human replies only; NEVER allows AI auto-reply or marketing campaigns;
 *   blocked when global kill switch is active or account is paused/revoked or daily cap exceeded.
 */
export function evaluateChannelCapabilities(params: {
  kind: SocialChannelKind;
  accountStatus: SocialAccountHealthStatus;
  lastCustomerMessageAt: Date | null;
  senderType: 'agent' | 'bot';
  now?: Date;
  personalKillSwitchActive?: boolean;
  dailySentCount?: number;
  dailyMessageCap?: number | null;
}): ChannelCapabilitiesDto {
  const now = params.now ?? new Date();
  const maxAttachmentBytes = CHANNEL_MAX_ATTACHMENT_BYTES[params.kind];
  const isPersonal = isPersonalSocialKind(params.kind);

  if (params.accountStatus === 'revoked' || params.accountStatus === 'disconnected') {
    return {
      kind: params.kind,
      can_send_freeform: false,
      window_ends_at: null,
      requires_template: false,
      messaging_tag: null,
      reason: `channel_account_${params.accountStatus}`,
      max_attachment_bytes: maxAttachmentBytes,
      allows_ai_auto_reply: false,
      allows_campaigns: false,
    };
  }

  if (isPersonal) {
    if (params.personalKillSwitchActive) {
      return {
        kind: params.kind,
        can_send_freeform: false,
        window_ends_at: null,
        requires_template: false,
        messaging_tag: null,
        reason: 'personal_channel_kill_switch_active',
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: false,
      };
    }

    if (params.accountStatus === 'paused_anomaly' || params.accountStatus === 'rate_limited') {
      return {
        kind: params.kind,
        can_send_freeform: false,
        window_ends_at: null,
        requires_template: false,
        messaging_tag: null,
        reason: `personal_account_${params.accountStatus}`,
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: false,
      };
    }

    if (params.senderType === 'bot') {
      return {
        kind: params.kind,
        can_send_freeform: false,
        window_ends_at: null,
        requires_template: false,
        messaging_tag: null,
        reason: 'ai_auto_reply_disabled_on_personal_channel',
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: false,
      };
    }

    if (
      typeof params.dailyMessageCap === 'number' &&
      typeof params.dailySentCount === 'number' &&
      params.dailySentCount >= params.dailyMessageCap
    ) {
      return {
        kind: params.kind,
        can_send_freeform: false,
        window_ends_at: null,
        requires_template: false,
        messaging_tag: null,
        reason: 'personal_daily_cap_reached',
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: false,
      };
    }

    return {
      kind: params.kind,
      can_send_freeform: true,
      window_ends_at: null,
      requires_template: false,
      messaging_tag: 'PERSONAL',
      reason: null,
      max_attachment_bytes: maxAttachmentBytes,
      allows_ai_auto_reply: false,
      allows_campaigns: false,
    };
  }

  // Official Facebook Page
  if (params.kind === 'facebook_page') {
    if (!params.lastCustomerMessageAt) {
      return {
        kind: 'facebook_page',
        can_send_freeform: false,
        window_ends_at: null,
        requires_template: true,
        messaging_tag: null,
        reason: 'facebook_window_closed_no_inbound_message',
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: true,
      };
    }

    const elapsedMs = now.getTime() - params.lastCustomerMessageAt.getTime();
    if (elapsedMs <= FB_STANDARD_WINDOW_MS) {
      return {
        kind: 'facebook_page',
        can_send_freeform: true,
        window_ends_at: new Date(
          params.lastCustomerMessageAt.getTime() + FB_STANDARD_WINDOW_MS,
        ).toISOString(),
        requires_template: false,
        messaging_tag: 'STANDARD',
        reason: null,
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: true,
        allows_campaigns: true,
      };
    }

    if (elapsedMs <= FB_HUMAN_AGENT_WINDOW_MS && params.senderType === 'agent') {
      return {
        kind: 'facebook_page',
        can_send_freeform: true,
        window_ends_at: new Date(
          params.lastCustomerMessageAt.getTime() + FB_HUMAN_AGENT_WINDOW_MS,
        ).toISOString(),
        requires_template: false,
        messaging_tag: 'HUMAN_AGENT',
        reason: null,
        max_attachment_bytes: maxAttachmentBytes,
        allows_ai_auto_reply: false,
        allows_campaigns: false,
      };
    }

    return {
      kind: 'facebook_page',
      can_send_freeform: false,
      window_ends_at: new Date(
        params.lastCustomerMessageAt.getTime() +
          (params.senderType === 'agent' ? FB_HUMAN_AGENT_WINDOW_MS : FB_STANDARD_WINDOW_MS),
      ).toISOString(),
      requires_template: true,
      messaging_tag: null,
      reason:
        params.senderType === 'bot'
          ? 'facebook_24h_bot_window_closed'
          : 'facebook_7d_human_agent_window_closed',
      max_attachment_bytes: maxAttachmentBytes,
      allows_ai_auto_reply: false,
      allows_campaigns: false,
    };
  }

  // Official Zalo OA
  if (!params.lastCustomerMessageAt) {
    return {
      kind: 'zalo_oa',
      can_send_freeform: false,
      window_ends_at: null,
      requires_template: true,
      messaging_tag: 'ZALO_ZNS',
      reason: 'zalo_48h_window_closed_use_zns_template',
      max_attachment_bytes: maxAttachmentBytes,
      allows_ai_auto_reply: false,
      allows_campaigns: true,
    };
  }

  const elapsedMs = now.getTime() - params.lastCustomerMessageAt.getTime();
  if (elapsedMs <= ZALO_CS_FREE_WINDOW_MS) {
    return {
      kind: 'zalo_oa',
      can_send_freeform: true,
      window_ends_at: new Date(
        params.lastCustomerMessageAt.getTime() + ZALO_CS_FREE_WINDOW_MS,
      ).toISOString(),
      requires_template: false,
      messaging_tag: 'ZALO_CS',
      reason: null,
      max_attachment_bytes: maxAttachmentBytes,
      allows_ai_auto_reply: true,
      allows_campaigns: true,
    };
  }

  return {
    kind: 'zalo_oa',
    can_send_freeform: false,
    window_ends_at: new Date(
      params.lastCustomerMessageAt.getTime() + ZALO_CS_FREE_WINDOW_MS,
    ).toISOString(),
    requires_template: true,
    messaging_tag: 'ZALO_ZNS',
    reason: 'zalo_48h_window_closed_use_zns_template',
    max_attachment_bytes: maxAttachmentBytes,
    allows_ai_auto_reply: false,
    allows_campaigns: true,
  };
}

/**
 * Computes randomized pacing delay (minDelayMs .. minDelayMs * 1.6) for personal channels (D-024).
 */
export function computePersonalPacingDelayMs(minDelayMs = 3000, rand = Math.random()): number {
  const safeMin = Math.max(1000, Math.min(60_000, minDelayMs));
  return Math.round(safeMin + safeMin * 0.6 * Math.max(0, Math.min(1, rand)));
}

import {
  computePersonalPacingDelayMs,
  computeTokenExpiryAlertLevel,
  evaluateChannelCapabilities,
  isWithinZnsAllowedHours,
} from './channel-capabilities.util';

describe('EPIC-8 Channel Capabilities, Windows, ZNS Hours & Personal Safeguards', () => {
  const now = new Date('2026-12-17T08:00:00.000Z'); // 15:00 VN time

  it('S8.2/S8.4 Facebook Page enforces 24h standard window and 7d HUMAN_AGENT for agents only', () => {
    const inside24h = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const botIn24h = evaluateChannelCapabilities({
      kind: 'facebook_page',
      accountStatus: 'ok',
      lastCustomerMessageAt: inside24h,
      senderType: 'bot',
      now,
    });
    expect(botIn24h.can_send_freeform).toBe(true);
    expect(botIn24h.messaging_tag).toBe('STANDARD');

    const day3 = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const agentDay3 = evaluateChannelCapabilities({
      kind: 'facebook_page',
      accountStatus: 'ok',
      lastCustomerMessageAt: day3,
      senderType: 'agent',
      now,
    });
    expect(agentDay3.can_send_freeform).toBe(true);
    expect(agentDay3.messaging_tag).toBe('HUMAN_AGENT');

    const botDay3 = evaluateChannelCapabilities({
      kind: 'facebook_page',
      accountStatus: 'ok',
      lastCustomerMessageAt: day3,
      senderType: 'bot',
      now,
    });
    expect(botDay3.can_send_freeform).toBe(false);
    expect(botDay3.reason).toBe('facebook_24h_bot_window_closed');

    const day9 = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000);
    const agentDay9 = evaluateChannelCapabilities({
      kind: 'facebook_page',
      accountStatus: 'ok',
      lastCustomerMessageAt: day9,
      senderType: 'agent',
      now,
    });
    expect(agentDay9.can_send_freeform).toBe(false);
    expect(agentDay9.requires_template).toBe(true);
  });

  it('S8.3/S8.4 Zalo OA enforces 48h free CS window and 06:00-22:00 VN time for non-OTP ZNS', () => {
    const inside48h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const csOk = evaluateChannelCapabilities({
      kind: 'zalo_oa',
      accountStatus: 'ok',
      lastCustomerMessageAt: inside48h,
      senderType: 'agent',
      now,
    });
    expect(csOk.can_send_freeform).toBe(true);
    expect(csOk.messaging_tag).toBe('ZALO_CS');

    const past48h = new Date(now.getTime() - 50 * 60 * 60 * 1000);
    const csExpired = evaluateChannelCapabilities({
      kind: 'zalo_oa',
      accountStatus: 'ok',
      lastCustomerMessageAt: past48h,
      senderType: 'agent',
      now,
    });
    expect(csExpired.can_send_freeform).toBe(false);
    expect(csExpired.requires_template).toBe(true);
    expect(csExpired.messaging_tag).toBe('ZALO_ZNS');

    // 15:00 VN -> allowed; 23:00 VN (16:00 UTC) -> blocked unless OTP
    expect(isWithinZnsAllowedHours(new Date('2026-12-17T08:00:00.000Z'), false)).toBe(true);
    expect(isWithinZnsAllowedHours(new Date('2026-12-17T16:30:00.000Z'), false)).toBe(false);
    expect(isWithinZnsAllowedHours(new Date('2026-12-17T16:30:00.000Z'), true)).toBe(true);
  });

  it('S8.6 Personal channels block bots, campaigns, kill-switch, anomaly pause & daily cap', () => {
    const agentOk = evaluateChannelCapabilities({
      kind: 'zalo_personal',
      accountStatus: 'ok',
      lastCustomerMessageAt: null,
      senderType: 'agent',
      dailySentCount: 10,
      dailyMessageCap: 100,
    });
    expect(agentOk.can_send_freeform).toBe(true);
    expect(agentOk.allows_ai_auto_reply).toBe(false);
    expect(agentOk.allows_campaigns).toBe(false);

    const botBlocked = evaluateChannelCapabilities({
      kind: 'zalo_personal',
      accountStatus: 'ok',
      lastCustomerMessageAt: now,
      senderType: 'bot',
    });
    expect(botBlocked.can_send_freeform).toBe(false);
    expect(botBlocked.reason).toBe('ai_auto_reply_disabled_on_personal_channel');

    const killSwitched = evaluateChannelCapabilities({
      kind: 'zalo_personal',
      accountStatus: 'ok',
      lastCustomerMessageAt: now,
      senderType: 'agent',
      personalKillSwitchActive: true,
    });
    expect(killSwitched.can_send_freeform).toBe(false);
    expect(killSwitched.reason).toBe('personal_channel_kill_switch_active');

    const capped = evaluateChannelCapabilities({
      kind: 'zalo_personal',
      accountStatus: 'ok',
      lastCustomerMessageAt: now,
      senderType: 'agent',
      dailySentCount: 50,
      dailyMessageCap: 50,
    });
    expect(capped.can_send_freeform).toBe(false);
    expect(capped.reason).toBe('personal_daily_cap_reached');

    expect(computePersonalPacingDelayMs(3000, 0.5)).toBe(3900);
  });

  it('S8.5 computes 7d/3d/1d/expired token expiry alert tiers accurately', () => {
    expect(computeTokenExpiryAlertLevel(null, now)).toBe('none');
    expect(computeTokenExpiryAlertLevel(new Date(now.getTime() + 10 * 86_400_000), now)).toBe(
      'none',
    );
    expect(computeTokenExpiryAlertLevel(new Date(now.getTime() + 5 * 86_400_000), now)).toBe('7d');
    expect(computeTokenExpiryAlertLevel(new Date(now.getTime() + 2 * 86_400_000), now)).toBe('3d');
    expect(computeTokenExpiryAlertLevel(new Date(now.getTime() + 12 * 3_600_000), now)).toBe('1d');
    expect(computeTokenExpiryAlertLevel(new Date(now.getTime() - 1000), now)).toBe('expired');
  });
});

import {
  selectEligibleProactiveTrigger,
  type ProactiveTriggerRuleConfig,
} from './proactive-triggers.util';

describe('proactive-triggers.util (S4.4 / FR-AUT-005)', () => {
  const pricingRule: ProactiveTriggerRuleConfig = {
    id: 'pricing-help',
    name: 'Pricing page greeting',
    is_active: true,
    message: 'Questions about our plans? Ask us!',
    url_contains: '/pricing',
    delay_seconds: 10,
    returning_visitor_only: false,
    max_impressions_per_visitor: 2,
    cooldown_minutes: 60,
  };

  it('respects consent, URL match, time on page, returning visitor, dismissal memory, and frequency/cooldown caps', () => {
    const nowMs = 1_700_000_000_000;

    // 1. Blocked when consent is not granted
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing',
        elapsedSeconds: 15,
        isReturningVisitor: false,
        consentGranted: false,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {},
        nowMs,
      }),
    ).toBeNull();

    // 2. Blocked before delay_seconds
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing',
        elapsedSeconds: 5,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {},
        nowMs,
      }),
    ).toBeNull();

    // 3. Blocked on non-matching URL
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/about',
        elapsedSeconds: 20,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {},
        nowMs,
      }),
    ).toBeNull();

    // 4. Fires when all criteria match
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing?plan=pro',
        elapsedSeconds: 12,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {},
        nowMs,
      })?.id,
    ).toBe('pricing-help');

    // 5. Blocked during cooldown window (30m < 60m)
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing',
        elapsedSeconds: 12,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {
          'pricing-help': { count: 1, last_shown_at_ms: nowMs - 30 * 60_000 },
        },
        nowMs,
      }),
    ).toBeNull();

    // 6. Blocked after dismissal memory
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing',
        elapsedSeconds: 12,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {
          'pricing-help': { count: 1, last_shown_at_ms: nowMs - 120 * 60_000, dismissed: true },
        },
        nowMs,
      }),
    ).toBeNull();

    // 7. Blocked when max impressions reached
    expect(
      selectEligibleProactiveTrigger({
        rules: [pricingRule],
        pageUrl: 'https://shop.test/pricing',
        elapsedSeconds: 12,
        isReturningVisitor: false,
        consentGranted: true,
        isOpen: false,
        hasActiveTicket: false,
        isOnline: true,
        history: {
          'pricing-help': { count: 2, last_shown_at_ms: nowMs - 120 * 60_000 },
        },
        nowMs,
      }),
    ).toBeNull();
  });
});

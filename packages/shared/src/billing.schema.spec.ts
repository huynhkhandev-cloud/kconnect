import {
  checkoutRequestSchema,
  entitlementValueSchema,
  featureKeySchema,
  sepayWebhookPayloadSchema,
  vndAmountSchema,
} from './billing.schema';

describe('S6.5–S6.8 billing.schema validation', () => {
  it('enforces integer non-negative VND amounts and snake_case feature keys', () => {
    expect(vndAmountSchema.safeParse(0).success).toBe(true);
    expect(vndAmountSchema.safeParse(299000).success).toBe(true);
    expect(vndAmountSchema.safeParse(299.5).success).toBe(false);
    expect(vndAmountSchema.safeParse(-1000).success).toBe(false);

    expect(featureKeySchema.safeParse('tickets_per_month').success).toBe(true);
    expect(featureKeySchema.safeParse('TicketsPerMonth').success).toBe(false);
  });

  it('validates entitlement values including -1 unlimited and strict checkout / SePay payloads', () => {
    expect(entitlementValueSchema.safeParse(-1).success).toBe(true);
    expect(entitlementValueSchema.safeParse(-2).success).toBe(false);
    expect(entitlementValueSchema.safeParse(['manual', 'round_robin']).success).toBe(true);
    expect(
      checkoutRequestSchema.safeParse({ plan_code: 'starter', interval: 'year' }).success,
    ).toBe(true);
    expect(
      checkoutRequestSchema.safeParse({ plan_code: 'starter', interval: 'week' }).success,
    ).toBe(false);

    expect(
      sepayWebhookPayloadSchema.safeParse({
        id: 92704,
        gateway: 'Vietcombank',
        transactionDate: '2026-12-15 10:00:00',
        accountNumber: '0123499999',
        code: 'KC7F3K9QXA',
        content: 'chuyen tien KC7F3K9QXA',
        transferType: 'in',
        transferAmount: 299000,
      }).success,
    ).toBe(true);
    expect(
      sepayWebhookPayloadSchema.safeParse({
        id: 92704,
        gateway: 'Vietcombank',
        transactionDate: '2026-12-15 10:00:00',
        accountNumber: '0123499999',
        content: 'test',
        transferType: 'in',
        transferAmount: 299.99,
      }).success,
    ).toBe(false);
  });
});

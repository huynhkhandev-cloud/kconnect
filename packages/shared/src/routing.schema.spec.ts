import { createRoutingRuleRequestSchema, simulateRoutingRequestSchema } from './routing.schema';

describe('routing.schema (S2.2)', () => {
  it('validates routing rules and rejects empty targets or malformed field paths', () => {
    const valid = createRoutingRuleRequestSchema.safeParse({
      name: 'Billing URL rule',
      position: 10,
      conditions: {
        match: 'all',
        items: [
          { field: 'channel.type', operator: 'eq', value: 'web_chat' },
          { field: 'source.page_url', operator: 'contains', value: '/billing' },
          { field: 'contact.custom_fields.plan', operator: 'in', value: ['pro', 'enterprise'] },
          { field: 'time.is_within_business_hours', operator: 'is_false' },
        ],
      },
      target: {
        team_id: '6571a1f2c3d4e5f607182930',
        priority: 'high',
      },
      stop_on_match: true,
    });
    expect(valid.success).toBe(true);

    // Reject empty target
    expect(
      createRoutingRuleRequestSchema.safeParse({
        name: 'Empty target',
        conditions: { match: 'all', items: [] },
        target: {},
      }).success,
    ).toBe(false);

    // Reject non-dotted field
    expect(
      createRoutingRuleRequestSchema.safeParse({
        name: 'Bad field',
        conditions: {
          match: 'all',
          items: [{ field: 'invalidfield', operator: 'eq', value: 'x' }],
        },
        target: { priority: 'high' },
      }).success,
    ).toBe(false);
  });

  it('validates simulate routing payloads strictly', () => {
    const ok = simulateRoutingRequestSchema.safeParse({
      channel_type: 'web_chat',
      source: { page_url: 'https://shop.example.com/billing', country: 'VN' },
      contact: { email: 'vip@enterprise.io', custom_fields: { plan: 'enterprise' } },
      message: { content: 'Double charge refund request', has_attachments: false },
    });
    expect(ok.success).toBe(true);
  });
});

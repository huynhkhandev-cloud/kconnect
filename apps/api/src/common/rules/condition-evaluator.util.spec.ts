import {
  ConditionEvaluatorRegistry,
  validateConditionGroupRegexes,
  type RuleEvaluationContext,
} from './condition-evaluator.util';

describe('T2.2.1 ConditionEvaluatorRegistry', () => {
  const evaluator = new ConditionEvaluatorRegistry();

  const ctx: RuleEvaluationContext = {
    channel: { id: 'ch1', type: 'web_chat' },
    source: {
      page_url: 'https://shop.example.com/billing/invoices',
      referrer: 'https://google.com',
      country: 'VN',
      device_type: 'mobile',
    },
    contact: {
      email: 'ceo@acme.io',
      is_identity_verified: true,
      tag_ids: ['tag-vip'],
      custom_fields: { plan: 'enterprise', seats: 120 },
      ticket_count: 3,
    },
    ticket: {
      priority: 'high',
      category_id: 'cat-billing',
      tag_ids: ['tag-urgent'],
      subject: 'Invoice double charge',
      status: 'new',
      language: 'vi',
      custom_fields: { order_id: 'ORD-99' },
    },
    message: {
      content: 'Please help with a double charge on my card',
      has_attachments: true,
    },
    time: {
      is_within_business_hours: false,
      weekday: 6,
      hour: 22,
    },
  };

  it('evaluates all namespaces and operators accurately (case-insensitive)', () => {
    expect(
      evaluator.evaluateGroup(
        {
          match: 'all',
          items: [
            { field: 'channel.type', operator: 'eq', value: 'WEB_CHAT' },
            { field: 'source.page_url', operator: 'contains', value: '/BILLING' },
            { field: 'contact.email_domain', operator: 'eq', value: 'acme.io' },
            { field: 'contact.is_returning', operator: 'is_true' },
            { field: 'contact.custom_fields.plan', operator: 'in', value: ['pro', 'enterprise'] },
            { field: 'contact.custom_fields.seats', operator: 'gte', value: 100 },
            { field: 'ticket.tag_ids', operator: 'contains', value: 'tag-urgent' },
            { field: 'ticket.subject', operator: 'starts_with', value: 'invoice' },
            { field: 'message.content', operator: 'matches', value: 'refund|double charge' },
            { field: 'message.has_attachments', operator: 'is_true' },
            { field: 'time.is_within_business_hours', operator: 'is_false' },
            { field: 'time.hour', operator: 'gt', value: 18 },
            { field: 'ticket.custom_fields.order_id', operator: 'exists' },
          ],
        },
        ctx,
      ),
    ).toBe(true);

    // Match 'any' succeeds if one condition matches
    expect(
      evaluator.evaluateGroup(
        {
          match: 'any',
          items: [
            { field: 'source.country', operator: 'eq', value: 'US' },
            { field: 'source.country', operator: 'eq', value: 'VN' },
          ],
        },
        ctx,
      ),
    ).toBe(true);

    // Custom namespace registration works
    evaluator.registerNamespace('custom_ext', (sub) => (sub[0] === 'flag' ? 'enabled' : undefined));
    expect(
      evaluator.evaluateItem({ field: 'custom_ext.flag', operator: 'eq', value: 'enabled' }, ctx),
    ).toBe(true);
  });

  it('flags unsafe ReDoS regexes during condition group validation', () => {
    const issues = validateConditionGroupRegexes({
      match: 'all',
      items: [{ field: 'message.content', operator: 'matches', value: '(a+)+$' }],
    });
    expect(issues.length).toBe(1);
    expect(issues[0]?.field).toBe('conditions.items.0.value');
  });
});

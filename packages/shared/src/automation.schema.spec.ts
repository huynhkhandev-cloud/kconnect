import {
  createAutomationRuleRequestSchema,
  sendCannedActionParamsSchema,
  testAutomationRuleRequestSchema,
} from './automation.schema';

describe('automation.schema (S3.1)', () => {
  it('validates a rule with conditions and actions', () => {
    const parsed = createAutomationRuleRequestSchema.parse({
      name: 'Urgent billing keywords',
      trigger: 'ticket.created',
      conditions: {
        match: 'any',
        items: [
          {
            field: 'message.content',
            operator: 'matches',
            value: 'refund|chargeback',
          },
        ],
      },
      actions: [
        { type: 'set_field', params: { field: 'priority', value: 'high' } },
        { type: 'notify', params: { target: 'managers', message: 'Urgent ticket' } },
      ],
    });
    expect(parsed.is_active).toBe(true);
    expect(parsed.actions[0]?.on_error).toBe('continue');
  });

  it('rejects rules with zero actions or invalid trigger', () => {
    expect(
      createAutomationRuleRequestSchema.safeParse({
        name: 'Empty',
        trigger: 'ticket.created',
        actions: [],
      }).success,
    ).toBe(false);

    expect(
      createAutomationRuleRequestSchema.safeParse({
        name: 'Bad trigger',
        trigger: 'unknown.event',
        actions: [{ type: 'close_ticket', params: {} }],
      }).success,
    ).toBe(false);
  });

  it('requires at least one content source on send_canned and valid ObjectId on test', () => {
    expect(sendCannedActionParamsSchema.safeParse({}).success).toBe(false);
    expect(sendCannedActionParamsSchema.safeParse({ content: 'We will reply soon.' }).success).toBe(
      true,
    );
    expect(
      testAutomationRuleRequestSchema.safeParse({
        ticket_id: '6571a0ee0000000000000001',
      }).success,
    ).toBe(true);
  });
});

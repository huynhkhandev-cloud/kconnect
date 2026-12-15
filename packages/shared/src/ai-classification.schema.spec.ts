import { ticketSuggestionResponseSchema } from './ai-classification.schema';

describe('ai-classification.schema (S4.1)', () => {
  it('validates ticket classification suggestion payloads strictly', () => {
    expect(
      ticketSuggestionResponseSchema.safeParse({
        id: '507f1f77bcf86cd799439011',
        ticket_id: '507f1f77bcf86cd799439012',
        provider: 'keyword',
        status: 'pending',
        suggested_category_id: '507f1f77bcf86cd799439013',
        suggested_category_name: 'Billing',
        suggested_priority: 'high',
        sentiment: 'negative',
        language: 'vi',
        confidence: 0.84,
        rationale: 'Matched billing refund keywords',
        auto_applied: false,
        created_at: '2026-12-15T03:00:00.000Z',
        updated_at: '2026-12-15T03:00:00.000Z',
      }).success,
    ).toBe(true);

    expect(
      ticketSuggestionResponseSchema.safeParse({
        id: '507f1f77bcf86cd799439011',
        ticket_id: '507f1f77bcf86cd799439012',
        provider: 'keyword',
        status: 'pending',
        suggested_category_id: null,
        suggested_category_name: null,
        suggested_priority: null,
        sentiment: 'neutral',
        language: 'en',
        confidence: 1.5,
        rationale: 'out of range',
        auto_applied: false,
        created_at: '2026-12-15T03:00:00.000Z',
        updated_at: '2026-12-15T03:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});

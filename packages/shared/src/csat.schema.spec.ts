import { submitEmailCsatRequestSchema, submitWidgetCsatRequestSchema } from './csat.schema';

describe('csat.schema (S3.3)', () => {
  it('accepts ratings 1..5 and rejects out-of-range ratings', () => {
    expect(
      submitWidgetCsatRequestSchema.safeParse({
        ticket_id: '6571a0ee0000000000000001',
        rating: 5,
        comment: 'Great help!',
      }).success,
    ).toBe(true);

    expect(
      submitWidgetCsatRequestSchema.safeParse({
        ticket_id: '6571a0ee0000000000000001',
        rating: 6,
      }).success,
    ).toBe(false);

    expect(
      submitEmailCsatRequestSchema.safeParse({
        token: 'signed-csat-jwt-token-123456',
        rating: 4,
      }).success,
    ).toBe(true);
  });
});

import {
  connectHubRequestSchema,
  createKnowledgeDocumentRequestSchema,
  testQueryRequestSchema,
  updateAiSettingsRequestSchema,
} from './ai-knowledge.schema';

describe('EPIC-7 ai-knowledge.schema validation', () => {
  it('enforces orgk_ key prefix, valid org id, and strict fields on connectHubRequestSchema', () => {
    expect(
      connectHubRequestSchema.safeParse({
        org_id: 'acme-support',
        api_key: 'orgk_live_1234567890abcdef',
      }).success,
    ).toBe(true);

    expect(
      connectHubRequestSchema.safeParse({
        org_id: 'acme-support',
        api_key: 'sk_wrong_prefix_12345678',
      }).success,
    ).toBe(false);

    expect(
      connectHubRequestSchema.safeParse({
        org_id: '../etc/passwd',
        api_key: 'orgk_live_1234567890abcdef',
      }).success,
    ).toBe(false);
  });

  it('validates knowledge documents, settings updates, and test queries strictly', () => {
    expect(
      createKnowledgeDocumentRequestSchema.safeParse({
        title: 'Shipping & Refund Policy',
        body: 'Refunds are processed within 7 business days.',
        source: 'docs',
        format: 'markdown',
      }).success,
    ).toBe(true);

    expect(
      createKnowledgeDocumentRequestSchema.safeParse({
        title: 'Bad',
        body: 'hi',
        unknown_field: true,
      }).success,
    ).toBe(false);

    expect(
      updateAiSettingsRequestSchema.safeParse({
        mode: 'auto_outside_hours',
        guardrails: { max_replies_per_ticket: 3, min_hits: 2 },
      }).success,
    ).toBe(true);

    expect(
      testQueryRequestSchema.safeParse({
        query: 'How long does shipping take?',
        token_budget: 4000,
      }).success,
    ).toBe(true);
  });
});

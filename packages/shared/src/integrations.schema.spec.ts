import { createApiTokenSchema, createWebhookEndpointSchema } from './integrations.schema';

describe('integrations.schema', () => {
  it('validates API token creation with scopes and expiry', () => {
    const parsed = createApiTokenSchema.parse({
      name: 'CRM Sync Token',
      scopes: ['tickets:read', 'contacts:write'],
      expires_in_days: 90,
    });
    expect(parsed.scopes).toEqual(['tickets:read', 'contacts:write']);
  });

  it('rejects empty scopes or invalid webhook URLs', () => {
    expect(() => createApiTokenSchema.parse({ name: 'Bad', scopes: [] })).toThrow();
    expect(() =>
      createWebhookEndpointSchema.parse({
        name: 'Bad hook',
        url: 'not-a-url',
        events: ['ticket.created'],
      }),
    ).toThrow();
  });
});

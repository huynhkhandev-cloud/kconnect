import { createApiToken, createWebhookEndpoint } from './integrations.api';

describe('FR-INT-001 and FR-INT-002 settings requests', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('sends JSON objects to both creation endpoints', async () => {
    const send = jest
      .fn()
      .mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true, data: {} }) });
    global.fetch = send;
    const token = { name: 'Sync', scopes: ['tickets:read' as const] };
    const hook = {
      name: 'Alerts',
      events: ['ticket.created' as const],
      url: 'https://hooks.example.org/alerts',
    };
    await createApiToken(token);
    await createWebhookEndpoint(hook);
    expect(send).toHaveBeenCalledWith(
      expect.stringMatching(/api-tokens$/),
      expect.objectContaining({ body: JSON.stringify(token) }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.stringMatching(/webhooks$/),
      expect.objectContaining({ body: JSON.stringify(hook) }),
    );
  });
});

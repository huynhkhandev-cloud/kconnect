import {
  facebookChannelConfigSchema,
  facebookWebhookPayloadSchema,
  zaloChannelConfigSchema,
  zaloWebhookEventSchema,
} from './social-channels.schema';

describe('social-channels.schema', () => {
  it('validates Zalo OA config and inbound webhook event', () => {
    const cfg = zaloChannelConfigSchema.parse({
      app_id: '123456',
      oa_id: 'oa_999',
      oa_secret_key: 'zalo-secret-key-1234',
      access_token: 'zalo-token-value-1234',
    });
    expect(cfg.oa_id).toBe('oa_999');

    const evt = zaloWebhookEventSchema.parse({
      app_id: '123456',
      event_name: 'user_send_text',
      timestamp: 1734220000000,
      sender: { id: 'zalo_user_1' },
      recipient: { id: 'oa_999' },
      message: { msg_id: 'zmsg_1', text: 'Xin chào shop' },
    });
    expect(evt.timestamp).toBe('1734220000000');
  });

  it('validates Facebook Messenger config and webhook payload', () => {
    const cfg = facebookChannelConfigSchema.parse({
      page_id: 'page_123',
      app_secret: 'fb-app-secret-12345',
      page_access_token: 'fb-page-token-12345',
      verify_token: 'verify_abc123',
    });
    expect(cfg.page_id).toBe('page_123');

    const payload = facebookWebhookPayloadSchema.parse({
      object: 'page',
      entry: [
        {
          id: 'page_123',
          time: 1734220000,
          messaging: [
            {
              sender: { id: 'psid_42' },
              recipient: { id: 'page_123' },
              message: { mid: 'm_123', text: 'Hello Messenger' },
            },
          ],
        },
      ],
    });
    expect(payload.entry[0]?.messaging?.[0]?.sender.id).toBe('psid_42');
  });
});

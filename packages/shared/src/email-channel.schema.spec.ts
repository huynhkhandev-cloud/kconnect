import { emailChannelConfigSchema, inboundEmailWebhookRequestSchema } from './email-channel.schema';

describe('email-channel.schema (S3.2)', () => {
  it('validates email channel config and inbound webhook payloads', () => {
    const cfg = emailChannelConfigSchema.parse({
      inbound_address: 'support@acme.example.com',
      outbound_from: 'support@acme.example.com',
      webhook_secret: 'super-secret-webhook-signing-key',
    });
    expect(cfg.outbound_name).toBe('Support');
    expect(cfg.auto_reply_enabled).toBe(false);

    const inbound = inboundEmailWebhookRequestSchema.parse({
      message_id: '<msg-1@mail.example.com>',
      from_email: 'customer@example.com',
      to_email: 'support@acme.example.com',
      subject: 'Order issue',
      text: 'Help with my order',
    });
    expect(inbound.is_bounce).toBe(false);
    expect(inbound.references).toEqual([]);
  });

  it('rejects short webhook secrets and malformed addresses', () => {
    expect(
      emailChannelConfigSchema.safeParse({
        inbound_address: 'not-an-email',
        outbound_from: 'support@acme.example.com',
        webhook_secret: 'short',
      }).success,
    ).toBe(false);
  });
});

import {
  createWidgetSessionRequestSchema,
  widgetOfflineMessageRequestSchema,
  widgetSendMessageRequestSchema,
} from './widget.schema';

describe('FR-INT-003 widget API shared schemas', () => {
  it('validates session bootstrap, visitor messages, and offline messages', () => {
    const session = createWidgetSessionRequestSchema.parse({
      channel_token: 'ch_pub_1234567890',
      visitor_id: 'vis_12345678',
      page: { url: 'https://shop.example.com/pricing', title: 'Pricing' },
      language: 'vi',
    });
    expect(session.channel_token).toBe('ch_pub_1234567890');

    const msg = widgetSendMessageRequestSchema.parse({
      content: 'Hi there!',
      client_message_id: 'c-msg-1',
    });
    expect(msg.attachment_ids).toEqual([]);

    const offline = widgetOfflineMessageRequestSchema.parse({
      name: 'Minh',
      email: 'minh@example.com',
      message: 'Please call me tomorrow',
    });
    expect(offline.email).toBe('minh@example.com');

    expect(
      widgetSendMessageRequestSchema.safeParse({
        content: '',
      }).success,
    ).toBe(false);
  });
});

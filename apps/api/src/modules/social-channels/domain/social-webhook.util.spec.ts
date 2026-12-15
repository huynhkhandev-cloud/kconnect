import {
  computeFacebookWebhookSignature,
  computeZaloWebhookMac,
  formatSocialInboundMessage,
  isWithinPlatformReplyWindow,
  verifyFacebookWebhookSignature,
  verifyZaloWebhookSignature,
} from './social-webhook.util';

describe('social-webhook.util', () => {
  it('computes and verifies Zalo OA MAC signature in constant time', () => {
    const rawBody = JSON.stringify({ event_name: 'user_send_text', app_id: '12345' });
    const mac = computeZaloWebhookMac('12345', rawBody, '1734220000', 'oa-secret-999');

    expect(
      verifyZaloWebhookSignature({
        appId: '12345',
        rawBody,
        timestamp: '1734220000',
        oaSecretKey: 'oa-secret-999',
        headerValue: mac,
      }),
    ).toBe(true);

    expect(
      verifyZaloWebhookSignature({
        appId: '12345',
        rawBody,
        timestamp: '1734220000',
        oaSecretKey: 'oa-secret-999',
        headerValue: 'mac=0000000000000000000000000000000000000000000000000000000000000000',
      }),
    ).toBe(false);
  });

  it('computes and verifies Facebook X-Hub-Signature-256 in constant time', () => {
    const rawBody = JSON.stringify({ object: 'page', entry: [] });
    const sig = computeFacebookWebhookSignature('fb-app-secret', rawBody);

    expect(verifyFacebookWebhookSignature('fb-app-secret', rawBody, sig)).toBe(true);
    expect(verifyFacebookWebhookSignature('fb-app-secret', `${rawBody} `, sig)).toBe(false);
  });

  it('checks 24h/48h messaging windows and formats text with safe attachment URLs', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(isWithinPlatformReplyWindow(new Date('2026-12-15T00:00:00Z'), 24, now)).toBe(true);
    expect(isWithinPlatformReplyWindow(new Date('2026-12-14T11:59:59Z'), 24, now)).toBe(false);
    expect(isWithinPlatformReplyWindow(new Date('2026-12-13T13:00:00Z'), 48, now)).toBe(true);

    const formatted = formatSocialInboundMessage('See receipt', [
      { type: 'image', url: 'https://cdn.example.com/receipt.png', name: 'receipt.png' },
      { type: 'file', url: 'javascript:alert(1)' },
    ]);
    expect(formatted).toContain('[image: receipt.png](https://cdn.example.com/receipt.png)');
    expect(formatted).not.toContain('javascript:');
  });
});

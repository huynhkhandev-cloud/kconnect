import {
  computeOutboundWebhookSignature,
  computeWebhookRetryDelayMs,
  generateApiTokenValue,
  hashApiToken,
  validateSsrfSafeWebhookUrl,
} from './webhook-security.util';

describe('webhook-security.util', () => {
  it('blocks non-HTTPS, localhost, private IPv4/IPv6, and metadata SSRF targets', () => {
    for (const url of [
      'https://[2002:7f00:1::1]/',
      'https://[64:ff9b::a00:1]/',
      'https://localhost./',
      'https://198.18.1.1/',
    ]) {
      expect(validateSsrfSafeWebhookUrl(url).ok).toBe(false);
    }
    expect(validateSsrfSafeWebhookUrl('http://hooks.example.com/events').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://localhost/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://127.0.0.1/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://10.0.0.5/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://192.168.1.10/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://172.16.0.1/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://[::1]/hook').ok).toBe(false);
    expect(validateSsrfSafeWebhookUrl('https://user:pass@hooks.example.com/hook').ok).toBe(false);

    expect(validateSsrfSafeWebhookUrl('https://hooks.partner.example.com/kconnect').ok).toBe(true);
  });

  it('generates prefixed tokens hashed via SHA-256 and computes HMAC signatures & backoff', () => {
    const token = generateApiTokenValue();
    expect(token.plainToken.startsWith('kc_live_')).toBe(true);
    expect(hashApiToken(token.plainToken)).toBe(token.tokenHash);

    const sig = computeOutboundWebhookSignature('whsec_demo', '{"event":"ticket.created"}');
    expect(sig.startsWith('sha256=')).toBe(true);
    expect(computeWebhookRetryDelayMs(1)).toBe(30_000);
    expect(computeWebhookRetryDelayMs(2)).toBe(120_000);
  });
});

import {
  buildOutboundEmailMessageId,
  detectAutoReplyOrBounce,
  extractTicketCodeFromSubject,
  htmlToPlainText,
  sanitizeEmailHtml,
  signEmailWebhookPayload,
  stripQuotedEmailReply,
  verifyEmailWebhookSignature,
} from './email-parser.util';

describe('FR-CHN-003 & T3.2.2/T3.2.4 Email parsing, HTML sanitization and security (unit)', () => {
  it('strips scripts, iframes, event handlers, and javascript: links while keeping safe markup', () => {
    const malicious =
      '<p onclick="alert(1)">Hello <b>An</b></p><script>steal()</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(2)">Bad</a><a href="https://kconnect.example.com/order">Good</a>';
    const safe = sanitizeEmailHtml(malicious);

    expect(safe).not.toContain('<script');
    expect(safe).not.toContain('steal()');
    expect(safe).not.toContain('<iframe');
    expect(safe).not.toContain('onclick');
    expect(safe).not.toContain('javascript:');
    expect(safe).toContain('<p>Hello <b>An</b></p>');
    expect(safe).toContain(
      '<a href="https://kconnect.example.com/order" rel="noopener noreferrer nofollow" target="_blank">Good</a>',
    );

    const plain = htmlToPlainText(malicious);
    expect(plain).toContain('Hello An');
    expect(plain).not.toContain('steal()');
  });

  it('strips quoted reply chains and email signatures', () => {
    const raw = [
      'Thanks, I attached my receipt.',
      '',
      'On Mon, Dec 14, 2026 at 10:00 AM Support <support@acme.test> wrote:',
      '> Please send your receipt.',
    ].join('\n');
    expect(stripQuotedEmailReply(raw)).toBe('Thanks, I attached my receipt.');
  });

  it('extracts ticket codes from bracketed or plain subjects', () => {
    expect(extractTicketCodeFromSubject('Re: [KC-000123] Payment question')).toBe('KC-000123');
    expect(extractTicketCodeFromSubject('Follow up on KC-000456')).toBe('KC-000456');
    expect(extractTicketCodeFromSubject('No code here')).toBeNull();
  });

  it('detects bounces and auto-responders to prevent email loops', () => {
    expect(
      detectAutoReplyOrBounce({
        fromEmail: 'mailer-daemon@mail.example.com',
        subject: 'Delivery Status Notification (Failure)',
      }),
    ).toBe('bounce');

    expect(
      detectAutoReplyOrBounce({
        fromEmail: 'alice@example.com',
        subject: 'Re: [KC-000010] Order',
        headers: { 'Auto-Submitted': 'auto-replied' },
      }),
    ).toBe('auto_reply');

    expect(
      detectAutoReplyOrBounce({
        fromEmail: 'alice@example.com',
        subject: 'Need help with invoice',
        headers: { 'Auto-Submitted': 'no' },
      }),
    ).toBeNull();
  });

  it('verifies webhook HMAC-SHA256 signatures in constant time and formats Message-IDs', () => {
    const secret = 'webhook-signing-secret-123456';
    const payload = '{"message_id":"<1@a.com>"}';
    const sig = signEmailWebhookPayload(secret, payload);

    expect(verifyEmailWebhookSignature(secret, payload, sig)).toBe(true);
    expect(verifyEmailWebhookSignature(secret, payload, `sha256=${sig}`)).toBe(true);
    expect(verifyEmailWebhookSignature(secret, payload, 'deadbeef')).toBe(false);
    expect(buildOutboundEmailMessageId('KC-000042', '6571a0ee01', 'support@acme.test')).toBe(
      '<kc.kc-000042.6571a0ee01@acme.test>',
    );
  });
});

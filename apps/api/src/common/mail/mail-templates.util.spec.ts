import { AppError } from '../errors/app-error.util';
import {
  assertSafeEmailRecipient,
  renderNotificationEmail,
  sanitizeEmailSubject,
} from './mail-templates.util';

describe('FR-NTF-002 / T1.11.2 mail templates and header injection protection', () => {
  it('blocks CRLF header injection in recipients and strips newlines from subjects', () => {
    expect(() => assertSafeEmailRecipient('victim@example.com\r\nBcc: evil@attacker.com')).toThrow(
      AppError,
    );
    expect(() => assertSafeEmailRecipient('user@example.com\nX-Inject: 1')).toThrow(AppError);
    expect(assertSafeEmailRecipient(' agent@example.com ')).toBe('agent@example.com');
    expect(sanitizeEmailSubject('Hello\r\nBcc: evil@attacker.com')).toBe(
      'Hello Bcc: evil@attacker.com',
    );
  });

  it('renders vi and en HTML + text templates with HTML escaping and safe CTA URLs', () => {
    const vi = renderNotificationEmail('ticket_assigned', 'vi', {
      recipientName: '<b>Linh</b>',
      ticketCode: 'KC-000007',
      actorName: 'Admin',
      preview: '<script>alert(1)</script>',
      ticketUrl: 'https://app.kconnect.local/inbox/123',
    });
    expect(vi.subject).toContain('KC-000007');
    expect(vi.html).not.toContain('<script>');
    expect(vi.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(vi.html).toContain('https://app.kconnect.local/inbox/123');

    const en = renderNotificationEmail('offline_confirmation', 'en', {
      recipientName: 'Alex',
      ticketCode: 'KC-000008',
      preview: 'Need help',
      ticketUrl: 'javascript:alert(1)',
    });
    expect(en.subject).toContain('KC-000008');
    expect(en.html).not.toContain('javascript:');
  });
});

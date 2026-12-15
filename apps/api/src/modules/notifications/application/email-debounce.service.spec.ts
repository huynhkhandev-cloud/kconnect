import type { MailMessage, MailPort } from '../../../common/mail/mail.port';
import { EMAIL_DEBOUNCE_WINDOW_MS, EmailDebounceService } from './email-debounce.service';

describe('FR-NTF-002 / T1.11.3 EmailDebounceService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sends at most 1 email per (recipient, ticket) within 5 minutes and allows again after 5 minutes', async () => {
    const sent: MailMessage[] = [];
    const mailPort: MailPort = {
      send: jest.fn((msg: MailMessage) => {
        sent.push(msg);
        return Promise.resolve();
      }),
    };

    const dispatcher = new EmailDebounceService(mailPort);

    // First send succeeds
    const first = await dispatcher.dispatchIfAllowed({
      recipientEmail: 'agent@example.com',
      ticketId: 'tkt-1',
      template: 'new_customer_message',
      locale: 'vi',
      vars: { ticketCode: 'KC-000001', preview: 'First message' },
    });
    expect(first).toBe(true);
    expect(sent).toHaveLength(1);

    // Rapid follow-ups within 5 min on SAME ticket are debounced
    jest.advanceTimersByTime(60_000);
    const second = await dispatcher.dispatchIfAllowed({
      recipientEmail: 'agent@example.com',
      ticketId: 'tkt-1',
      template: 'new_customer_message',
      locale: 'vi',
      vars: { ticketCode: 'KC-000001', preview: 'Second message' },
    });
    expect(second).toBe(false);
    expect(sent).toHaveLength(1);

    // Different ticket for same recipient is NOT blocked
    const otherTicket = await dispatcher.dispatchIfAllowed({
      recipientEmail: 'agent@example.com',
      ticketId: 'tkt-2',
      template: 'ticket_assigned',
      locale: 'en',
      vars: { ticketCode: 'KC-000002', actorName: 'Admin' },
    });
    expect(otherTicket).toBe(true);
    expect(sent).toHaveLength(2);

    // After 5 full minutes, same ticket sends again
    jest.advanceTimersByTime(EMAIL_DEBOUNCE_WINDOW_MS);
    const afterWindow = await dispatcher.dispatchIfAllowed({
      recipientEmail: 'agent@example.com',
      ticketId: 'tkt-1',
      template: 'new_customer_message',
      locale: 'vi',
      vars: { ticketCode: 'KC-000001', preview: 'Third message' },
    });
    expect(afterWindow).toBe(true);
    expect(sent).toHaveLength(3);
  });
});

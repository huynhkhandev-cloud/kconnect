import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SupportedLocale } from '@kconnect/shared';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  renderNotificationEmail,
  type NotificationEmailTemplateKey,
  type NotificationEmailTemplateVars,
} from '../../../common/mail/mail-templates.util';

export const EMAIL_DEBOUNCE_WINDOW_MS = 5 * 60 * 1000;

export interface DebouncedEmailDispatchInput {
  recipientEmail: string;
  ticketId: string;
  template: NotificationEmailTemplateKey;
  locale: SupportedLocale;
  vars: NotificationEmailTemplateVars;
  now?: number;
}

/**
 * Debounces notification emails to at most 1 per (recipient, ticket) per 5 minutes (FR-NTF-002, T1.11.3).
 */
@Injectable()
export class EmailDebounceService {
  private readonly logger = new Logger(EmailDebounceService.name);
  private readonly lastSentAt = new Map<string, number>();

  constructor(
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
  ) {}

  async dispatchIfAllowed(input: DebouncedEmailDispatchInput): Promise<boolean> {
    const now = input.now ?? Date.now();
    const key = `${input.recipientEmail.toLowerCase()}:${input.ticketId}`;
    const prev = this.lastSentAt.get(key);

    if (prev !== undefined && now - prev < EMAIL_DEBOUNCE_WINDOW_MS) {
      return false;
    }

    // Prune stale entries occasionally so map stays bounded
    if (this.lastSentAt.size > 5000) {
      for (const [k, ts] of this.lastSentAt.entries()) {
        if (now - ts >= EMAIL_DEBOUNCE_WINDOW_MS) {
          this.lastSentAt.delete(k);
        }
      }
    }

    this.lastSentAt.set(key, now);

    const rendered = renderNotificationEmail(input.template, input.locale, input.vars);
    try {
      await this.mailPort.send({
        to: input.recipientEmail,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      return true;
    } catch (err) {
      this.logger.warn(
        { err, to: input.recipientEmail, ticket_id: input.ticketId },
        'Failed to deliver debounced notification email',
      );
      return false;
    }
  }

  clearHistory(): void {
    this.lastSentAt.clear();
  }
}

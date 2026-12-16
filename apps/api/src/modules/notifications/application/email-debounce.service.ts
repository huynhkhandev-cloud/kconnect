import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { emailChannelConfigSchema } from '@kconnect/shared';
import { ChannelsService } from '../../channels';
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
    private readonly channels?: ChannelsService,
  ) {}

  private async sender() {
    if (!TenantContext.get() || !this.channels) return {};
    const channels = await this.channels.listChannels({ type: 'email', is_active: true });
    for (const channel of channels) {
      const config = emailChannelConfigSchema.safeParse(
        this.channels.decryptChannelConfig(channel),
      );
      if (config.success)
        return { from: config.data.outbound_from, replyTo: config.data.inbound_address };
    }
    return {};
  }

  async dispatchIfAllowed(input: DebouncedEmailDispatchInput): Promise<boolean> {
    const now = input.now ?? Date.now();
    const key = `${TenantContext.get()?.workspaceId ?? 'legacy'}:${input.recipientEmail.toLowerCase()}:${input.ticketId}`;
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
        ...(await this.sender()),
        to: input.recipientEmail,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      return true;
    } catch (err) {
      if (this.lastSentAt.get(key) === now) this.lastSentAt.delete(key);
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

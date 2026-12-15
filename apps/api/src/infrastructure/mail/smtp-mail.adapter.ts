import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { AppConfigService } from '../../common/config/app-config.service';
import type { MailMessage, MailPort } from '../../common/mail/mail.port';
import {
  assertSafeEmailRecipient,
  sanitizeEmailSubject,
} from '../../common/mail/mail-templates.util';

@Injectable()
export class SmtpMailAdapter implements MailPort {
  private readonly logger = new Logger(SmtpMailAdapter.name);
  private readonly transporter: Transporter | null;

  constructor(private readonly config: AppConfigService) {
    const host = this.config.get('SMTP_HOST');
    if (!host) {
      this.transporter = null;
      return;
    }

    const user = this.config.get('SMTP_USER');
    const pass = this.config.get('SMTP_PASSWORD');
    this.transporter = nodemailer.createTransport({
      host,
      port: this.config.get('SMTP_PORT'),
      secure: this.config.get('SMTP_PORT') === 465,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  async send(message: MailMessage): Promise<void> {
    const safeTo = assertSafeEmailRecipient(message.to);
    const safeSubject = sanitizeEmailSubject(message.subject);

    if (!this.transporter) {
      this.logger.log({ to: safeTo, subject: safeSubject }, 'Mail skipped (no SMTP_HOST)');
      return;
    }

    await this.transporter.sendMail({
      from: this.config.get('MAIL_FROM') ?? 'no-reply@kconnect.local',
      to: safeTo,
      subject: safeSubject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
  }
}

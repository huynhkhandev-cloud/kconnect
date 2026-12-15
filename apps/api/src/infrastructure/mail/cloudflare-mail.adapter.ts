import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import type { MailMessage, MailPort } from '../../common/mail/mail.port';
import {
  assertSafeEmailRecipient,
  sanitizeEmailSubject,
} from '../../common/mail/mail-templates.util';

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_FROM = 'no-reply@kconnect.local';

interface CloudflareApiError {
  code?: number;
  message?: string;
}

interface CloudflareSendResponse {
  success?: boolean;
  errors?: CloudflareApiError[];
}

/**
 * Sends mail through the Cloudflare Email Service REST API
 * (POST /accounts/{account_id}/email/sending/send, token permission "Email Sending Write").
 * When the account id or token is missing the adapter logs and skips, like the previous SMTP adapter.
 */
@Injectable()
export class CloudflareMailAdapter implements MailPort {
  private readonly logger = new Logger(CloudflareMailAdapter.name);

  constructor(private readonly config: AppConfigService) {}

  async send(message: MailMessage): Promise<void> {
    const safeTo = assertSafeEmailRecipient(message.to);
    const safeSubject = sanitizeEmailSubject(message.subject);

    const accountId = this.config.get('CLOUDFLARE_ACCOUNT_ID');
    const apiToken = this.config.get('CLOUDFLARE_EMAIL_API_TOKEN');
    if (!accountId || !apiToken) {
      this.logger.log(
        { to: safeTo, subject: safeSubject },
        'Mail skipped (CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_EMAIL_API_TOKEN not set)',
      );
      return;
    }

    const safeHeaders = message.headers
      ? Object.fromEntries(
          Object.entries(message.headers).map(([k, v]) => [
            k.replace(/[\r\n]+/g, '').trim(),
            v.replace(/[\r\n]+/g, ' ').trim(),
          ]),
        )
      : undefined;

    const response = await fetch(
      `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/email/sending/send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: message.from
            ? assertSafeEmailRecipient(message.from)
            : (this.config.get('MAIL_FROM') ?? DEFAULT_FROM),
          to: safeTo,
          ...(message.replyTo ? { reply_to: assertSafeEmailRecipient(message.replyTo) } : {}),
          subject: safeSubject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
          ...(safeHeaders && Object.keys(safeHeaders).length > 0 ? { headers: safeHeaders } : {}),
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );

    const payload = await this.readPayload(response);
    if (!response.ok || payload?.success === false) {
      const detail = (payload?.errors ?? [])
        .map((error) => `${error.code ?? '?'}: ${error.message ?? 'unknown'}`)
        .join('; ');
      this.logger.error(
        { status: response.status, to: safeTo, detail },
        'Cloudflare Email Service rejected the message',
      );
      throw new Error(
        `Cloudflare Email Service request failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }
  }

  private async readPayload(response: Response): Promise<CloudflareSendResponse | null> {
    try {
      return (await response.json()) as CloudflareSendResponse;
    } catch {
      return null;
    }
  }
}

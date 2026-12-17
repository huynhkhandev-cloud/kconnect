import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  CampaignMailProvider,
  CampaignMailSendInput,
  CampaignMailSendResult,
} from '../../domain/campaign-mail.port';

/**
 * Default bulk campaign email adapter (D-025).
 * Records dispatched messages deterministically for local/test environments;
 * production bulk providers (SES/SendGrid/Mailgun/Resend) plug cleanly into `CampaignMailProvider`.
 */
@Injectable()
export class DefaultCampaignMailAdapter implements CampaignMailProvider {
  readonly sentLog: Array<CampaignMailSendInput & { providerMessageId: string }> = [];

  sendBulkEmail(input: CampaignMailSendInput): Promise<CampaignMailSendResult> {
    const providerMessageId = `cmp_mail_${randomBytes(8).toString('hex')}`;
    this.sentLog.push({ ...input, providerMessageId });
    return Promise.resolve({ providerMessageId });
  }
}

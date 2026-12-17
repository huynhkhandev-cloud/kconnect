export const CAMPAIGN_MAIL_PROVIDER = Symbol('CAMPAIGN_MAIL_PROVIDER');

export interface CampaignMailSendInput {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  listUnsubscribeUrl: string;
  headers?: Record<string, string>;
}

export interface CampaignMailSendResult {
  providerMessageId: string;
}

/**
 * Bulk marketing email provider port (D-025 — strictly separate from transactional Cloudflare Mail).
 */
export interface CampaignMailProvider {
  sendBulkEmail(input: CampaignMailSendInput): Promise<CampaignMailSendResult>;
}

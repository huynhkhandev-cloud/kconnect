import type {
  CampaignChannel,
  CampaignRecipientStatus,
  CampaignStatus,
  EmailDesignBlock,
} from '@kconnect/shared';
import type {
  CampaignEntity,
  CampaignRecipientEntity,
  MessageTemplateEntity,
  SendingDomainEntity,
  SuppressionEntryEntity,
} from './campaigns.entity';

export const CAMPAIGNS_REPOSITORY = Symbol('CAMPAIGNS_REPOSITORY');

export interface CampaignsRepository {
  createTemplate(input: {
    workspaceId: string;
    channel: CampaignChannel;
    name: string;
    subject: string | null;
    preheader: string | null;
    blocks: EmailDesignBlock[];
    html: string;
    text: string;
    externalTemplateId: string | null;
    variables: string[];
    warnings: string[];
    createdBy: string | null;
  }): Promise<MessageTemplateEntity>;
  listTemplates(workspaceId: string): Promise<MessageTemplateEntity[]>;
  findTemplateById(workspaceId: string, id: string): Promise<MessageTemplateEntity | null>;

  createSendingDomain(input: {
    workspaceId: string;
    domain: string;
    dnsRecords: SendingDomainEntity['dnsRecords'];
  }): Promise<SendingDomainEntity>;
  listSendingDomains(workspaceId: string): Promise<SendingDomainEntity[]>;
  findSendingDomainById(workspaceId: string, id: string): Promise<SendingDomainEntity | null>;
  verifySendingDomain(workspaceId: string, id: string): Promise<SendingDomainEntity | null>;

  upsertSuppression(input: {
    workspaceId: string;
    channel: CampaignChannel;
    address: string;
    reason: SuppressionEntryEntity['reason'];
  }): Promise<SuppressionEntryEntity>;
  listSuppressions(
    workspaceId: string,
    channel?: CampaignChannel,
  ): Promise<SuppressionEntryEntity[]>;
  isSuppressed(workspaceId: string, channel: CampaignChannel, address: string): Promise<boolean>;

  createCampaign(input: {
    workspaceId: string;
    name: string;
    objective: string | null;
    channel: CampaignChannel;
    templateId: string;
    segmentId: string;
    sendingDomainId: string | null;
    scheduledAt: Date | null;
    timezone: string;
    isOtp: boolean;
    createdBy: string | null;
  }): Promise<CampaignEntity>;
  listCampaigns(workspaceId: string): Promise<CampaignEntity[]>;
  findCampaignById(workspaceId: string, id: string): Promise<CampaignEntity | null>;
  updateCampaign(
    workspaceId: string,
    id: string,
    patch: Partial<{
      status: CampaignStatus;
      totals: CampaignEntity['totals'];
      startedAt: Date | null;
      finishedAt: Date | null;
    }>,
  ): Promise<CampaignEntity | null>;

  upsertRecipientIdempotent(input: {
    workspaceId: string;
    campaignId: string;
    customerId: string;
    stepIndex: number;
    channel: CampaignChannel;
    address: string;
    status: CampaignRecipientStatus;
    providerMessageId?: string | null;
    costVnd?: number;
    error?: string | null;
  }): Promise<{ recipient: CampaignRecipientEntity; isDuplicate: boolean }>;
  listRecipients(
    workspaceId: string,
    campaignId: string,
    limit?: number,
  ): Promise<CampaignRecipientEntity[]>;
  findRecipientByProviderMessageId(
    providerMessageId: string,
  ): Promise<CampaignRecipientEntity | null>;
  updateRecipientStatus(
    workspaceId: string,
    id: string,
    status: CampaignRecipientStatus,
  ): Promise<CampaignRecipientEntity | null>;
}

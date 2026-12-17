import type {
  CampaignChannel,
  CampaignRecipientStatus,
  CampaignStatus,
  EmailDesignBlock,
} from '@kconnect/shared';

export interface MessageTemplateEntity {
  id: string;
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
  approvalStatus: 'approved' | 'pending' | 'rejected';
  warnings: string[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface SendingDomainEntity {
  id: string;
  workspaceId: string;
  domain: string;
  verified: boolean;
  dnsRecords: Array<{ type: 'TXT' | 'CNAME'; host: string; value: string }>;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface SuppressionEntryEntity {
  id: string;
  workspaceId: string;
  channel: CampaignChannel;
  address: string;
  reason: 'unsubscribe' | 'hard_bounce' | 'complaint' | 'manual';
  createdAt: Date;
}

export interface CampaignEntity {
  id: string;
  workspaceId: string;
  name: string;
  objective: string | null;
  channel: CampaignChannel;
  templateId: string;
  segmentId: string;
  sendingDomainId: string | null;
  status: CampaignStatus;
  scheduledAt: Date | null;
  timezone: string;
  isOtp: boolean;
  totals: {
    targeted: number;
    eligible: number;
    skipped: number;
    sent: number;
    delivered: number;
    opened: number;
    clicked: number;
    bounced: number;
    complained: number;
    unsubscribed: number;
    failed: number;
    cost_vnd: number;
  };
  createdBy: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CampaignRecipientEntity {
  id: string;
  workspaceId: string;
  campaignId: string;
  customerId: string;
  stepIndex: number;
  channel: CampaignChannel;
  address: string;
  status: CampaignRecipientStatus;
  providerMessageId: string | null;
  costVnd: number;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

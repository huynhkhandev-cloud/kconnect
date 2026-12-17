import type {
  OutboundDeliveryStatus,
  SocialAccountHealthStatus,
  SocialChannelKind,
} from '@kconnect/shared';

export interface ChannelAccountEntity {
  id: string;
  workspaceId: string;
  kind: SocialChannelKind;
  externalId: string;
  displayName: string;
  credentialsCiphertext: string;
  webhookSecretCiphertext: string | null;
  status: SocialAccountHealthStatus;
  tokenExpiresAt: Date | null;
  lastActivityAt: Date | null;
  lastError: string | null;
  riskConsentVersion: string | null;
  riskConsentAcceptedBy: string | null;
  riskConsentAcceptedAt: Date | null;
  dailyMessageCap: number | null;
  minDelayMs: number | null;
  dailySentCount: number;
  dailySentDate: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface ChannelIdentityEntity {
  id: string;
  workspaceId: string;
  channelAccountId: string;
  kind: SocialChannelKind;
  externalUserId: string;
  contactId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  phone: string | null;
  profileSnapshot: Record<string, unknown>;
  lastInteractionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface OutboundDeliveryEntity {
  id: string;
  workspaceId: string;
  channelAccountId: string;
  ticketId: string | null;
  messageId: string;
  externalMessageId: string | null;
  kind: SocialChannelKind;
  status: OutboundDeliveryStatus;
  messagingTag: string | null;
  error: string | null;
  attempts: number;
  costVnd: number;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

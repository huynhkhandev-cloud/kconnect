import type {
  OutboundDeliveryStatus,
  SocialAccountHealthStatus,
  SocialChannelKind,
} from '@kconnect/shared';
import type {
  ChannelAccountEntity,
  ChannelIdentityEntity,
  OutboundDeliveryEntity,
} from './social-channel.entity';

export const CHANNEL_ACCOUNT_REPOSITORY = Symbol('CHANNEL_ACCOUNT_REPOSITORY');
export const CHANNEL_IDENTITY_REPOSITORY = Symbol('CHANNEL_IDENTITY_REPOSITORY');
export const OUTBOUND_DELIVERY_REPOSITORY = Symbol('OUTBOUND_DELIVERY_REPOSITORY');

export interface CreateChannelAccountInput {
  workspaceId: string;
  kind: SocialChannelKind;
  externalId: string;
  displayName: string;
  credentialsCiphertext: string;
  webhookSecretCiphertext?: string | null;
  status?: SocialAccountHealthStatus;
  tokenExpiresAt?: Date | null;
  riskConsentVersion?: string | null;
  riskConsentAcceptedBy?: string | null;
  riskConsentAcceptedAt?: Date | null;
  dailyMessageCap?: number | null;
  minDelayMs?: number | null;
}

export interface UpdateChannelAccountPatch {
  displayName?: string;
  credentialsCiphertext?: string;
  webhookSecretCiphertext?: string | null;
  status?: SocialAccountHealthStatus;
  tokenExpiresAt?: Date | null;
  lastActivityAt?: Date | null;
  lastError?: string | null;
  dailySentCount?: number;
  dailySentDate?: string | null;
}

export interface ChannelAccountRepository {
  create(input: CreateChannelAccountInput): Promise<ChannelAccountEntity>;
  findById(workspaceId: string, id: string): Promise<ChannelAccountEntity | null>;
  findByExternalId(
    workspaceId: string,
    kind: SocialChannelKind,
    externalId: string,
  ): Promise<ChannelAccountEntity | null>;
  listByWorkspace(
    workspaceId: string,
    filter?: { kind?: SocialChannelKind; status?: SocialAccountHealthStatus },
  ): Promise<ChannelAccountEntity[]>;
  countByKinds(workspaceId: string, kinds: readonly SocialChannelKind[]): Promise<number>;
  update(
    workspaceId: string,
    id: string,
    patch: UpdateChannelAccountPatch,
  ): Promise<ChannelAccountEntity | null>;
  delete(workspaceId: string, id: string): Promise<boolean>;
  listExpiringBefore(cutoff: Date): Promise<ChannelAccountEntity[]>;
}

export interface UpsertChannelIdentityInput {
  workspaceId: string;
  channelAccountId: string;
  kind: SocialChannelKind;
  externalUserId: string;
  contactId?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  phone?: string | null;
  profileSnapshot?: Record<string, unknown>;
  lastInteractionAt?: Date | null;
}

export interface ChannelIdentityRepository {
  upsert(input: UpsertChannelIdentityInput): Promise<ChannelIdentityEntity>;
  findByExternalUser(
    workspaceId: string,
    channelAccountId: string,
    externalUserId: string,
  ): Promise<ChannelIdentityEntity | null>;
  listByAccount(workspaceId: string, channelAccountId: string): Promise<ChannelIdentityEntity[]>;
  deleteByExternalUser(
    workspaceId: string,
    kind: SocialChannelKind,
    externalUserId: string,
  ): Promise<number>;
}

export interface CreateOutboundDeliveryInput {
  workspaceId: string;
  channelAccountId: string;
  ticketId: string | null;
  messageId: string;
  externalMessageId?: string | null;
  kind: SocialChannelKind;
  status: OutboundDeliveryStatus;
  messagingTag?: string | null;
  error?: string | null;
  attempts?: number;
  costVnd?: number;
}

export interface OutboundDeliveryRepository {
  create(input: CreateOutboundDeliveryInput): Promise<OutboundDeliveryEntity>;
  findById(workspaceId: string, id: string): Promise<OutboundDeliveryEntity | null>;
  listByWorkspace(
    workspaceId: string,
    filter?: {
      status?: OutboundDeliveryStatus;
      channelAccountId?: string;
      limit?: number;
    },
  ): Promise<OutboundDeliveryEntity[]>;
  updateStatus(
    workspaceId: string,
    id: string,
    patch: {
      status: OutboundDeliveryStatus;
      externalMessageId?: string | null;
      error?: string | null;
      attempts?: number;
    },
  ): Promise<OutboundDeliveryEntity | null>;
}

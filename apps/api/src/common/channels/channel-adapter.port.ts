import type {
  ChannelCapabilitiesDto,
  ChannelType,
  SocialAccountHealthStatus,
} from '@kconnect/shared';

export interface ChannelOutboundMessage {
  ticketId: string;
  ticketCode: string;
  ticketSubject: string;
  messageId: string;
  content: string;
  contentHtml?: string | null;
  recipientEmail: string | null;
  recipientExternalId: string | null;
  inReplyTo?: string | null;
  references?: string[];
  senderType?: 'agent' | 'bot' | 'system';
  messagingTag?: 'STANDARD' | 'HUMAN_AGENT' | 'ZALO_CS' | 'ZALO_ZNS' | 'PERSONAL';
}

export interface ChannelConnectivityResult {
  ok: boolean;
  channelType: ChannelType;
  details: Record<string, unknown>;
  error?: string;
}

export interface ChannelHealthSnapshot {
  status: SocialAccountHealthStatus;
  tokenExpiresAt: Date | null;
  lastError: string | null;
}

/**
 * Hexagonal port for pluggable channel adapters (Email, Zalo OA, Facebook Messenger, Personal).
 * docs/03-architecture.md §6 & docs/22-social-channels.md §2.
 */
export interface ChannelAdapter<TInboundPayload = unknown, TInboundResult = unknown> {
  readonly channelType: ChannelType;
  receiveInbound(
    channelPublicToken: string,
    payload: TInboundPayload,
    headers: Record<string, string | undefined>,
  ): Promise<TInboundResult>;
  sendOutbound(
    channelId: string,
    message: ChannelOutboundMessage,
  ): Promise<{ externalId?: string }>;
  testConnectivity(channelId: string): Promise<ChannelConnectivityResult>;
  capabilities?(params: {
    lastCustomerMessageAt: Date | null;
    senderType: 'agent' | 'bot';
    now?: Date;
  }): ChannelCapabilitiesDto;
  health?(accountId: string): Promise<ChannelHealthSnapshot>;
}

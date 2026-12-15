import type { ChannelType } from '@kconnect/shared';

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
}

export interface ChannelConnectivityResult {
  ok: boolean;
  channelType: ChannelType;
  details: Record<string, unknown>;
  error?: string;
}

/**
 * Hexagonal port for pluggable channel adapters (Email, Zalo OA, Facebook Messenger).
 * docs/03-architecture.md §6.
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
}

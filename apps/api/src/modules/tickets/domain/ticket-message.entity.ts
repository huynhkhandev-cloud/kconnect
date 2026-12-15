import type { DeliveryStatus, MessageSenderType, MessageType } from '@kconnect/shared';

export interface TicketMessageEntity {
  id: string;
  ticketId: string;
  senderType: MessageSenderType;
  senderId: string | null;
  type: MessageType;
  content: string;
  contentHtml: string | null;
  isInternal: boolean;
  mentionUserIds: string[];
  attachmentIds: string[];
  clientMessageId: string | null;
  deliveryStatus: DeliveryStatus;
  deliveredAt: Date | null;
  readAt: Date | null;
  externalId: string | null;
  metadata: Record<string, unknown>;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateTicketMessageInput {
  ticketId: string;
  senderType: MessageSenderType;
  senderId: string | null;
  type: MessageType;
  content: string;
  contentHtml?: string | null;
  isInternal: boolean;
  mentionUserIds: string[];
  attachmentIds: string[];
  clientMessageId: string | null;
  externalId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ListTicketMessagesFilter {
  cursor?: string;
  afterId?: string;
  limit: number;
  includeInternal: boolean;
}

export interface CursorMessagesPage {
  items: TicketMessageEntity[];
  nextCursor: string | null;
  hasMore: boolean;
}

const MENTION_ID_REGEX = /@\[[^\]]{1,80}\]\(([a-f\d]{24})\)/gi;

/**
 * Combines explicit `mention_user_ids` with inline `@[Name](24-hex-id)` tokens, deduplicated.
 */
export function extractMentionUserIds(
  content: string,
  explicitIds: readonly string[] = [],
): string[] {
  const result = new Set<string>(explicitIds);
  for (const match of content.matchAll(MENTION_ID_REGEX)) {
    const id = match[1];
    if (id) {
      result.add(id);
    }
  }
  return Array.from(result);
}

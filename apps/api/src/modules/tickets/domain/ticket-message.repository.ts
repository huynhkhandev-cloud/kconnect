import type { MessageSenderType } from '@kconnect/shared';
import type {
  CreateTicketMessageInput,
  CursorMessagesPage,
  ListTicketMessagesFilter,
  TicketMessageEntity,
} from './ticket-message.entity';

export const TICKET_MESSAGE_REPOSITORY = Symbol('TICKET_MESSAGE_REPOSITORY');

export interface CreateMessageIdempotentResult {
  message: TicketMessageEntity;
  isDuplicate: boolean;
}

export interface TicketMessageRepository {
  findById(id: string): Promise<TicketMessageEntity | null>;
  findByTicketAndClientMessageId(
    ticketId: string,
    clientMessageId: string,
  ): Promise<TicketMessageEntity | null>;
  createIdempotent(input: CreateTicketMessageInput): Promise<CreateMessageIdempotentResult>;
  listByTicket(ticketId: string, filter: ListTicketMessagesFilter): Promise<CursorMessagesPage>;
  markDelivered(ticketId: string, messageIds: string[], deliveredAt: Date): Promise<string[]>;
  markReadUpTo(
    ticketId: string,
    upToMessageId: string,
    targetSenderTypes: readonly MessageSenderType[],
    readAt: Date,
  ): Promise<string[]>;
  reassignMessagesToTicket(sourceTicketId: string, targetTicketId: string): Promise<number>;
  findByExternalId(externalId: string): Promise<TicketMessageEntity | null>;
  findExternalIdsForTicket(ticketId: string, limit?: number): Promise<string[]>;
  setExternalId(messageId: string, externalId: string): Promise<void>;
}

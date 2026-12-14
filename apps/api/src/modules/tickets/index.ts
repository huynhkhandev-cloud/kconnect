export { TicketsModule } from './tickets.module';
export {
  TicketsService,
  type CreateVisitorTicketInput,
  type HydratedTicketResult,
} from './application/tickets.service';
export {
  MessagesService,
  type SendContactMessageInput,
  type SendMessageResult,
} from './application/messages.service';
export { TicketAssignmentService } from './application/ticket-assignment.service';
export {
  TICKET_REPOSITORY,
  type ApplyPublicMessageCountersInput,
  type CreateTicketWithFirstMessageInput,
  type CursorTicketsPage,
  type ListTicketsFilter,
  type TicketRepository,
  type UpdateTicketOptimisticPatch,
} from './domain/ticket.repository';
export {
  TICKET_MESSAGE_REPOSITORY,
  type CreateMessageIdempotentResult,
  type TicketMessageRepository,
} from './domain/ticket-message.repository';
export {
  extractMentionUserIds,
  type CreateTicketMessageInput,
  type CursorMessagesPage,
  type ListTicketMessagesFilter,
  type TicketMessageEntity,
} from './domain/ticket-message.entity';
export { presentTicketMessage } from './presentation/messages.presenter';
export {
  ALLOWED_TICKET_STATUS_TRANSITIONS,
  EMPTY_TICKET_SOURCE_META,
  INITIAL_TICKET_SLA,
  TicketAggregate,
  canTransitionTicketStatus,
  deriveTicketSubject,
  formatTicketCode,
  truncateMessagePreview,
  type CustomerReplyStatusAction,
  type TicketEntity,
  type TicketSlaStateEntity,
  type TicketSourceMetaEntity,
  type TicketStatusTransitionResult,
} from './domain/ticket.entity';
export {
  type CreateTicketActivityInput,
  type TicketActivityEntity,
} from './domain/ticket-activity.entity';
export { presentTicket, presentTicketActivity } from './presentation/tickets.presenter';

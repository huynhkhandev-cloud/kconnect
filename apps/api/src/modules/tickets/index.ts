export { TicketsModule } from './tickets.module';
export {
  TicketsService,
  type CreateVisitorTicketInput,
  type HydratedTicketResult,
} from './application/tickets.service';
export {
  TICKET_REPOSITORY,
  type CreateTicketWithFirstMessageInput,
  type CursorTicketsPage,
  type ListTicketsFilter,
  type TicketRepository,
  type UpdateTicketOptimisticPatch,
} from './domain/ticket.repository';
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

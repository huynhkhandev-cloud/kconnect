import type {
  ChannelType,
  LiveBoard,
  LiveBoardQuery,
  MessageSenderType,
  SlaStatus,
  TicketCountsResponse,
  TicketPriority,
  TicketSort,
  TicketStatus,
  TicketView,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { AuditRecordEvent } from '../../../common/events/domain-events.constants';
import type { TicketEntity, TicketSlaStateEntity, TicketSourceMetaEntity } from './ticket.entity';
import type { CreateTicketActivityInput, TicketActivityEntity } from './ticket-activity.entity';

export const TICKET_REPOSITORY = Symbol('TICKET_REPOSITORY');

export interface CreateTicketWithFirstMessageInput {
  code: string;
  subject: string;
  channelId: string;
  channelType: ChannelType;
  contactId: string;
  status: TicketStatus;
  priority: TicketPriority;
  categoryId: string | null;
  tagIds: string[];
  teamId: string | null;
  assigneeId: string | null;
  assignedAt: Date | null;
  queuedAt: Date | null;
  customFields: Record<string, unknown>;
  sourceMeta: TicketSourceMetaEntity;
  relatedTicketId: string | null;
  firstMessage: {
    senderType: MessageSenderType;
    senderId: string | null;
    content: string;
    contentHtml?: string | null;
    attachmentIds?: string[];
    clientMessageId?: string | null;
    externalId?: string | null;
    metadata?: Record<string, unknown>;
  };
  activityActorType: 'user' | 'contact' | 'system';
  activityActorId: string | null;
}

export interface UpdateTicketOptimisticPatch {
  subject?: string;
  priority?: TicketPriority;
  categoryId?: string | null;
  tagIds?: string[];
  customFields?: Record<string, unknown>;
  status?: TicketStatus;
  resolvedAt?: Date | null;
  closedAt?: Date | null;
  sla?: TicketSlaStateEntity;
  teamId?: string | null;
  assigneeId?: string | null;
  assignedAt?: Date | null;
  queuedAt?: Date | null;
}

export interface ListTicketsFilter {
  status?: TicketStatus[];
  priority?: TicketPriority[];
  /** 'me' | 'none' | 24-hex ObjectId */
  assigneeId?: string;
  teamId?: string;
  channelId?: string;
  categoryId?: string;
  tagIds?: string[];
  contactId?: string;
  slaStatus?: SlaStatus[];
  q?: string;
  contactIdsForSearch?: string[];
  createdFrom?: Date;
  createdTo?: Date;
  view?: TicketView;
  sort: TicketSort;
  cursor?: string;
  limit: number;
}

export interface CursorTicketsPage {
  items: TicketEntity[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApplyPublicMessageCountersInput {
  sentAt: Date;
  preview: string;
  senderType: MessageSenderType;
  incrementUnreadAgent?: number;
  incrementUnreadContact?: number;
  setFirstResponseAtIfNull?: Date;
}

export interface AtomicAssignmentUpdateInput {
  expectedVersion?: number;
  teamId?: string | null;
  assigneeId: string | null;
  assignedAt: Date | null;
  queuedAt: Date | null;
  openIfNew?: boolean;
  supervisorAudit?: AuditRecordEvent;
}

export interface AtomicAssignmentUpdateResult {
  previous: TicketEntity;
  updated: TicketEntity;
}

export interface LiveTicketSnapshot {
  totals: LiveBoard['totals'];
  tickets: LiveBoard['tickets'];
  loads: Map<string, number>;
}

export interface TicketRepository {
  liveSnapshot(query: LiveBoardQuery): Promise<LiveTicketSnapshot>;
  nextTicketCode(): Promise<string>;
  findTicketByClientMessageId(
    contactId: string,
    channelId: string,
    clientMessageId: string,
  ): Promise<TicketEntity | null>;
  createWithFirstMessage(
    input: CreateTicketWithFirstMessageInput,
  ): Promise<{ ticket: TicketEntity; firstMessageId: string }>;
  findById(id: string): Promise<TicketEntity | null>;
  findByCode(code: string): Promise<TicketEntity | null>;
  findLatestActiveByContactAndChannel(
    contactId: string,
    channelId: string,
  ): Promise<TicketEntity | null>;
  list(actor: AuthenticatedUser, filter: ListTicketsFilter): Promise<CursorTicketsPage>;
  counts(actor: AuthenticatedUser): Promise<TicketCountsResponse>;
  updateWithOptimisticLock(
    id: string,
    expectedVersion: number | undefined,
    patch: UpdateTicketOptimisticPatch,
  ): Promise<TicketEntity>;
  claimAtomically(ticketId: string, assigneeId: string, now: Date): Promise<TicketEntity | null>;
  assignOrTransferAtomically(
    ticketId: string,
    input: AtomicAssignmentUpdateInput,
  ): Promise<AtomicAssignmentUpdateResult>;
  applyPublicMessageCounters(
    ticketId: string,
    input: ApplyPublicMessageCountersInput,
  ): Promise<TicketEntity | null>;
  transitionStatusIfEquals(
    ticketId: string,
    expectedStatus: TicketStatus,
    nextStatus: TicketStatus,
  ): Promise<TicketEntity | null>;
  resetUnreadCounter(ticketId: string, audience: 'agent' | 'contact'): Promise<void>;
  recordActivity(input: CreateTicketActivityInput): Promise<TicketActivityEntity>;
  listActivities(ticketId: string): Promise<TicketActivityEntity[]>;
  countOpenTicketsForTeam(teamId: string): Promise<number>;
  reassignOpenTickets(fromTeamId: string, toTeamId: string): Promise<number>;
  applyRoutingDecision(
    ticketId: string,
    patch: {
      teamId?: string | null;
      priority?: TicketPriority;
      categoryId?: string | null;
      queuedAt?: Date | null;
    },
  ): Promise<TicketEntity | null>;
  applyAutoAssignmentIfUnassigned(
    ticketId: string,
    input: { teamId: string; assigneeId: string; now: Date },
  ): Promise<TicketEntity | null>;
  findQueuedTicketsForTeam(teamId: string, limit: number): Promise<TicketEntity[]>;
  findAllQueuedTickets(limit: number): Promise<TicketEntity[]>;
  findActiveTicketsByAssignee(assigneeId: string): Promise<TicketEntity[]>;
  unassignToQueueAtomically(
    ticketId: string,
    expectedAssigneeId: string,
    now: Date,
  ): Promise<TicketEntity | null>;
  countActiveTicketsByAssignee(): Promise<Map<string, number>>;
  findTicketsDueForSlaCheck(now: Date, limit: number): Promise<TicketEntity[]>;
  findIdleTickets(cutoff: Date, limit: number): Promise<TicketEntity[]>;
  updateSlaState(ticketId: string, sla: TicketSlaStateEntity): Promise<TicketEntity | null>;
  setCsatResponseId(ticketId: string, csatResponseId: string): Promise<void>;
  markTicketMerged(sourceId: string, targetId: string, now: Date): Promise<TicketEntity | null>;
  incrementMessageCountForMerge(
    targetId: string,
    addedMessages: number,
    now: Date,
  ): Promise<TicketEntity | null>;
  explainInboxQuery(
    actor: AuthenticatedUser,
    filter: ListTicketsFilter,
  ): Promise<Record<string, unknown>>;
}

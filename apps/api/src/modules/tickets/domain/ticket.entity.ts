import type {
  ChannelType,
  DeviceType,
  MessageSenderType,
  SlaStatus,
  TicketPriority,
  TicketStatus,
} from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';

export interface TicketSourceMetaEntity {
  pageUrl: string | null;
  referrer: string | null;
  userAgent: string | null;
  ipHash: string | null;
  country: string | null;
  deviceType: DeviceType;
  language: string | null;
}

export const EMPTY_TICKET_SOURCE_META: TicketSourceMetaEntity = {
  pageUrl: null,
  referrer: null,
  userAgent: null,
  ipHash: null,
  country: null,
  deviceType: 'unknown',
  language: null,
};

export interface TicketSlaStateEntity {
  policyId: string | null;
  firstResponseDueAt: Date | null;
  resolutionDueAt: Date | null;
  status: SlaStatus;
  pausedAt: Date | null;
  pausedTotalMs: number;
  nextCheckAt: Date | null;
}

export const INITIAL_TICKET_SLA: TicketSlaStateEntity = {
  policyId: null,
  firstResponseDueAt: null,
  resolutionDueAt: null,
  status: 'none',
  pausedAt: null,
  pausedTotalMs: 0,
  nextCheckAt: null,
};

export interface TicketEntity {
  id: string;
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
  lastMessageAt: Date;
  lastMessagePreview: string;
  lastMessageSenderType: MessageSenderType;
  lastCustomerMessageAt: Date | null;
  messageCount: number;
  unreadAgentCount: number;
  unreadContactCount: number;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  sla: TicketSlaStateEntity;
  mergedIntoTicketId: string | null;
  relatedTicketId: string | null;
  csatResponseId: string | null;
  followerIds: string[];
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

/**
 * Authoritative status transition graph per docs/06-api-reference.md §2.6.
 */
export const ALLOWED_TICKET_STATUS_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  new: ['open', 'pending'],
  open: ['pending', 'resolved'],
  pending: ['open', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};

export function canTransitionTicketStatus(from: TicketStatus, to: TicketStatus): boolean {
  return ALLOWED_TICKET_STATUS_TRANSITIONS[from].includes(to);
}

export interface TicketStatusTransitionResult {
  from: TicketStatus;
  to: TicketStatus;
  isReopen: boolean;
}

export type CustomerReplyStatusAction = 'none' | 'resume' | 'reopen' | 'require_new_ticket';

export function formatTicketCode(seq: number): string {
  return `KC-${String(seq).padStart(6, '0')}`;
}

export function deriveTicketSubject(message: string, maxLength = 120): string {
  const collapsed = message.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return 'New conversation';
  }
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 1).trimEnd()}…`;
}

export function truncateMessagePreview(content: string, maxLength = 140): string {
  const collapsed = content.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 1).trimEnd()}…`;
}

export class TicketAggregate {
  private state: TicketEntity;

  constructor(initial: TicketEntity) {
    this.state = {
      ...initial,
      tagIds: [...initial.tagIds],
      followerIds: [...initial.followerIds],
      customFields: { ...initial.customFields },
      sourceMeta: { ...initial.sourceMeta },
      sla: { ...initial.sla },
    };
  }

  snapshot(): TicketEntity {
    return {
      ...this.state,
      tagIds: [...this.state.tagIds],
      followerIds: [...this.state.followerIds],
      customFields: { ...this.state.customFields },
      sourceMeta: { ...this.state.sourceMeta },
      sla: { ...this.state.sla },
    };
  }

  changeStatus(nextStatus: TicketStatus, now: Date = new Date()): TicketStatusTransitionResult {
    const from = this.state.status;
    if (!canTransitionTicketStatus(from, nextStatus)) {
      throw new AppError(
        'invalid_status_transition',
        `Cannot transition ticket from "${from}" to "${nextStatus}"`,
      );
    }

    const isReopen = from === 'resolved' && nextStatus === 'open';
    const nextSla: TicketSlaStateEntity = { ...this.state.sla };

    // Pause SLA clock when moving into `pending`; resume when leaving `pending`
    if (nextStatus === 'pending' && nextSla.pausedAt === null) {
      nextSla.pausedAt = now;
    } else if (from === 'pending' && nextSla.pausedAt !== null) {
      const elapsed = Math.max(0, now.getTime() - nextSla.pausedAt.getTime());
      nextSla.pausedTotalMs += elapsed;
      nextSla.pausedAt = null;
    }

    let resolvedAt = this.state.resolvedAt;
    let closedAt = this.state.closedAt;
    if (nextStatus === 'resolved') {
      resolvedAt = now;
    } else if (isReopen) {
      resolvedAt = null;
    } else if (nextStatus === 'closed') {
      closedAt = now;
    }

    this.state = {
      ...this.state,
      status: nextStatus,
      resolvedAt,
      closedAt,
      sla: nextSla,
      updatedAt: now,
    };

    return { from, to: nextStatus, isReopen };
  }

  changePriority(nextPriority: TicketPriority): {
    changed: boolean;
    from: TicketPriority;
    to: TicketPriority;
  } {
    const from = this.state.priority;
    if (from === nextPriority) {
      return { changed: false, from, to: nextPriority };
    }
    this.state = {
      ...this.state,
      priority: nextPriority,
    };
    return { changed: true, from, to: nextPriority };
  }

  resolveCustomerReplyAction(): CustomerReplyStatusAction {
    switch (this.state.status) {
      case 'closed':
        return 'require_new_ticket';
      case 'resolved':
        return 'reopen';
      case 'pending':
        return 'resume';
      default:
        return 'none';
    }
  }
}

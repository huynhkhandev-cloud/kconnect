import type { TicketStatus } from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';
import {
  ALLOWED_TICKET_STATUS_TRANSITIONS,
  TicketAggregate,
  canTransitionTicketStatus,
  deriveTicketSubject,
  formatTicketCode,
  truncateMessagePreview,
  type TicketEntity,
} from './ticket.entity';

function buildTicket(overrides: Partial<TicketEntity> = {}): TicketEntity {
  const now = new Date('2026-12-14T10:00:00.000Z');
  return {
    id: '6571a0ee0000000000000101',
    code: 'KC-000001',
    subject: 'Initial inquiry',
    channelId: '6571a0ee0000000000000010',
    channelType: 'web_chat',
    contactId: '6571a0ee0000000000000020',
    status: 'new',
    priority: 'normal',
    categoryId: null,
    tagIds: [],
    teamId: '6571a0ee0000000000000030',
    assigneeId: null,
    assignedAt: null,
    queuedAt: now,
    customFields: {},
    sourceMeta: {
      pageUrl: null,
      referrer: null,
      userAgent: null,
      ipHash: null,
      country: null,
      deviceType: 'unknown',
      language: null,
    },
    lastMessageAt: now,
    lastMessagePreview: 'Initial inquiry',
    lastMessageSenderType: 'contact',
    lastCustomerMessageAt: now,
    messageCount: 1,
    unreadAgentCount: 1,
    unreadContactCount: 0,
    firstResponseAt: null,
    resolvedAt: null,
    closedAt: null,
    sla: {
      policyId: null,
      firstResponseDueAt: null,
      resolutionDueAt: null,
      status: 'none',
      pausedAt: null,
      pausedTotalMs: 0,
      nextCheckAt: null,
    },
    mergedIntoTicketId: null,
    relatedTicketId: null,
    csatResponseId: null,
    followerIds: [],
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    version: 0,
    ...overrides,
  };
}

describe('FR-TKT-002, FR-TKT-003, FR-TKT-012 & T1.3.1 Ticket entity and status machine (TDD)', () => {
  const ALL_STATUSES: TicketStatus[] = ['new', 'open', 'pending', 'resolved', 'closed'];

  const ALLOWED_PAIRS = new Set<string>([
    'new->open',
    'new->pending',
    'open->pending',
    'open->resolved',
    'pending->open',
    'pending->resolved',
    'resolved->open',
    'resolved->closed',
  ]);

  // Exhaustive 5x5 = 25 edge matrix per docs/06-api-reference.md §2.6
  const edges: Array<[TicketStatus, TicketStatus, boolean]> = [];
  for (const from of ALL_STATUSES) {
    for (const to of ALL_STATUSES) {
      edges.push([from, to, ALLOWED_PAIRS.has(`${from}->${to}`)]);
    }
  }

  test.each(edges)('transition %s -> %s allowed=%s', (from, to, expectedAllowed) => {
    expect(canTransitionTicketStatus(from, to)).toBe(expectedAllowed);

    const aggregate = new TicketAggregate(buildTicket({ status: from }));
    const transitionTime = new Date('2026-12-14T11:00:00.000Z');

    if (expectedAllowed) {
      const result = aggregate.changeStatus(to, transitionTime);
      expect(result.from).toBe(from);
      expect(result.to).toBe(to);
      expect(result.isReopen).toBe(from === 'resolved' && to === 'open');
      expect(aggregate.snapshot().status).toBe(to);
    } else {
      let caught: unknown;
      try {
        aggregate.changeStatus(to, transitionTime);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe('invalid_status_transition');
      expect((caught as AppError).statusCode).toBe(409);
      expect(aggregate.snapshot().status).toBe(from);
    }
  });

  it('tracks resolved_at, closed_at, SLA pause/resume durations, and clears resolved_at on reopen', () => {
    const ticket = new TicketAggregate(buildTicket({ status: 'open' }));

    // open -> pending pauses SLA
    const t1 = new Date('2026-12-14T10:10:00.000Z');
    ticket.changeStatus('pending', t1);
    expect(ticket.snapshot().sla.pausedAt).toEqual(t1);

    // pending -> open resumes SLA and accumulates pausedTotalMs
    const t2 = new Date('2026-12-14T10:15:00.000Z');
    ticket.changeStatus('open', t2);
    expect(ticket.snapshot().sla.pausedAt).toBeNull();
    expect(ticket.snapshot().sla.pausedTotalMs).toBe(5 * 60 * 1000);

    // open -> resolved sets resolvedAt
    const t3 = new Date('2026-12-14T10:30:00.000Z');
    ticket.changeStatus('resolved', t3);
    expect(ticket.snapshot().resolvedAt).toEqual(t3);

    // resolved -> open reopens and clears resolvedAt
    const t4 = new Date('2026-12-14T10:40:00.000Z');
    const reopen = ticket.changeStatus('open', t4);
    expect(reopen.isReopen).toBe(true);
    expect(ticket.snapshot().resolvedAt).toBeNull();

    // open -> resolved -> closed sets closedAt
    const t5 = new Date('2026-12-14T11:00:00.000Z');
    ticket.changeStatus('resolved', t5);
    const t6 = new Date('2026-12-14T12:00:00.000Z');
    ticket.changeStatus('closed', t6);
    expect(ticket.snapshot().closedAt).toEqual(t6);
    expect(ALLOWED_TICKET_STATUS_TRANSITIONS.closed).toEqual([]);
  });

  it('determines customer reply actions accurately for reopen, resume, and closed follow-up', () => {
    expect(new TicketAggregate(buildTicket({ status: 'new' })).resolveCustomerReplyAction()).toBe(
      'none',
    );
    expect(new TicketAggregate(buildTicket({ status: 'open' })).resolveCustomerReplyAction()).toBe(
      'none',
    );
    expect(
      new TicketAggregate(buildTicket({ status: 'pending' })).resolveCustomerReplyAction(),
    ).toBe('resume');
    expect(
      new TicketAggregate(buildTicket({ status: 'resolved' })).resolveCustomerReplyAction(),
    ).toBe('reopen');
    expect(
      new TicketAggregate(buildTicket({ status: 'closed' })).resolveCustomerReplyAction(),
    ).toBe('require_new_ticket');
  });

  it('handles priority changes and pure ticket formatting helpers', () => {
    const ticket = new TicketAggregate(buildTicket({ priority: 'normal' }));
    expect(ticket.changePriority('normal')).toEqual({
      changed: false,
      from: 'normal',
      to: 'normal',
    });
    expect(ticket.changePriority('urgent')).toEqual({
      changed: true,
      from: 'normal',
      to: 'urgent',
    });
    expect(ticket.snapshot().priority).toBe('urgent');

    expect(formatTicketCode(1)).toBe('KC-000001');
    expect(formatTicketCode(123456)).toBe('KC-123456');
    expect(formatTicketCode(1234567)).toBe('KC-1234567');

    expect(deriveTicketSubject('  Hello\n  world  ')).toBe('Hello world');
    expect(deriveTicketSubject('x'.repeat(200)).length).toBe(120);
    expect(truncateMessagePreview('y'.repeat(200)).length).toBe(140);
  });
});

import {
  assignTicketRequestSchema,
  changeTicketStatusRequestSchema,
  createTicketRequestSchema,
  listTicketsQuerySchema,
  ticketActivityResponseSchema,
  ticketCountsResponseSchema,
  ticketResponseSchema,
  transferTicketRequestSchema,
  updateTicketRequestSchema,
} from './tickets.schema';

describe('Tickets schemas (FR-TKT-001..012)', () => {
  const idA = '507f1f77bcf86cd799439011';
  const idB = '507f1f77bcf86cd799439012';
  const now = '2026-12-14T10:00:00.000Z';

  it('validates create, update, and status change payloads strictly', () => {
    const create = createTicketRequestSchema.parse({
      contact_id: idA,
      channel_id: idB,
      subject: 'Payment failed',
      message: 'My card was declined twice',
      client_message_id: '7d2c0a4e-1111-4222-8333-444455556666',
    });
    expect(create.priority).toBe('normal');

    const patch = updateTicketRequestSchema.parse({
      priority: 'urgent',
      expected_version: 2,
      tag_ids: [idA],
    });
    expect(patch.expected_version).toBe(2);

    const status = changeTicketStatusRequestSchema.parse({
      status: 'resolved',
      reason: 'Issue fixed',
      expected_version: 3,
    });
    expect(status.status).toBe('resolved');

    expect(assignTicketRequestSchema.parse({ assignee_id: null }).assignee_id).toBeNull();
    expect(assignTicketRequestSchema.parse({ assignee_id: idA }).assignee_id).toBe(idA);

    expect(
      transferTicketRequestSchema.parse({
        team_id: idB,
        note: 'Needs billing team',
      }).team_id,
    ).toBe(idB);
    expect(transferTicketRequestSchema.safeParse({ note: 'Missing target' }).success).toBe(false);

    expect(
      updateTicketRequestSchema.safeParse({
        subject: 'Ok',
        unexpected: true,
      }).success,
    ).toBe(false);
  });

  it('parses comma-separated filters, assignee aliases, sorts, and rejects unknown query params', () => {
    const parsed = listTicketsQuerySchema.parse({
      status: 'new,open',
      priority: 'high,urgent',
      assignee_id: 'me',
      view: 'mine',
      tag_ids: `${idA},${idB}`,
      sla_status: 'at_risk,breached',
      limit: '50',
      sort: '-created_at',
    });
    expect(parsed.status).toEqual(['new', 'open']);
    expect(parsed.priority).toEqual(['high', 'urgent']);
    expect(parsed.assignee_id).toBe('me');
    expect(parsed.tag_ids).toEqual([idA, idB]);
    expect(parsed.sla_status).toEqual(['at_risk', 'breached']);
    expect(parsed.sort).toBe('-created_at');

    expect(listTicketsQuerySchema.parse({ status: ' , ' }).status).toBeUndefined();
    expect(listTicketsQuerySchema.parse({ assignee_id: 'none' }).assignee_id).toBe('none');
    expect(listTicketsQuerySchema.parse({ status: ['open'] }).status).toEqual(['open']);
    expect(listTicketsQuerySchema.safeParse({ extra_query: '1' }).success).toBe(false);
  });

  it('validates ticket, activity, and counts response schemas', () => {
    const ticket = ticketResponseSchema.parse({
      id: idA,
      code: 'KC-000001',
      subject: 'Need invoice',
      channel_id: idB,
      channel_type: 'web_chat',
      contact_id: idA,
      contact: { id: idA, name: 'An', email: 'an@example.com', avatar_url: null },
      status: 'new',
      priority: 'normal',
      category_id: null,
      tag_ids: [],
      team_id: null,
      assignee_id: null,
      assigned_at: null,
      queued_at: now,
      custom_fields: {},
      source_meta: {
        page_url: null,
        referrer: null,
        user_agent: null,
        ip_hash: null,
        country: null,
        device_type: 'unknown',
        language: null,
      },
      last_message_at: now,
      last_message_preview: 'Hello',
      last_message_sender_type: 'contact',
      last_customer_message_at: now,
      message_count: 1,
      unread_agent_count: 1,
      unread_contact_count: 0,
      first_response_at: null,
      resolved_at: null,
      closed_at: null,
      sla: {
        policy_id: null,
        first_response_due_at: null,
        resolution_due_at: null,
        status: 'none',
        paused_at: null,
        paused_total_ms: 0,
        next_check_at: null,
      },
      merged_into_ticket_id: null,
      related_ticket_id: null,
      version: 0,
      created_at: now,
      updated_at: now,
    });
    expect(ticket.code).toBe('KC-000001');

    expect(
      ticketActivityResponseSchema.parse({
        id: idB,
        ticket_id: idA,
        type: 'status_changed',
        actor_type: 'user',
        actor_id: idA,
        payload: { from: 'new', to: 'open' },
        created_at: now,
      }).type,
    ).toBe('status_changed');

    expect(
      ticketCountsResponseSchema.parse({
        mine: 2,
        unassigned: 3,
        team: 4,
        all: 5,
        by_status: { new: 1, open: 2, pending: 1, resolved: 1, closed: 0 },
      }).all,
    ).toBe(5);
  });
});

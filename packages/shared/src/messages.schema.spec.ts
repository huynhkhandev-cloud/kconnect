import {
  listMessagesQuerySchema,
  markTicketReadRequestSchema,
  markTicketReadResponseSchema,
  sendMessageRequestSchema,
  ticketMessageResponseSchema,
} from './messages.schema';

describe('Messages schemas (FR-TKT-004, FR-TKT-005, T1.4.1..T1.4.4)', () => {
  const idA = '507f1f77bcf86cd799439011';
  const idB = '507f1f77bcf86cd799439012';
  const now = '2026-12-14T10:00:00.000Z';

  it('validates send message payloads with limits (10k chars, <= 5 attachments)', () => {
    const parsed = sendMessageRequestSchema.parse({
      content: 'Hi! Could you share the last 4 digits?',
      client_message_id: '7d2c0a4e-1111-4222-8333-444455556666',
    });
    expect(parsed.type).toBe('text');
    expect(parsed.attachment_ids).toEqual([]);
    expect(parsed.mention_user_ids).toEqual([]);

    const note = sendMessageRequestSchema.parse({
      type: 'note',
      content: 'Please check billing @[Lead](507f1f77bcf86cd799439012)',
      mention_user_ids: [idB],
    });
    expect(note.type).toBe('note');

    expect(sendMessageRequestSchema.safeParse({ content: 'a'.repeat(10_001) }).success).toBe(false);
    expect(
      sendMessageRequestSchema.safeParse({
        content: 'Too many files',
        attachment_ids: [idA, idA, idA, idA, idA, idA],
      }).success,
    ).toBe(false);
  });

  it('parses listMessagesQuerySchema with include_internal coercion and after_id', () => {
    expect(listMessagesQuerySchema.parse({}).include_internal).toBe(true);
    expect(listMessagesQuerySchema.parse({ include_internal: 'false' }).include_internal).toBe(
      false,
    );
    expect(listMessagesQuerySchema.parse({ include_internal: 'true' }).include_internal).toBe(true);
    expect(listMessagesQuerySchema.parse({ include_internal: false }).include_internal).toBe(false);
    expect(listMessagesQuerySchema.parse({ after_id: idA, limit: '25' })).toMatchObject({
      after_id: idA,
      limit: 25,
    });
    expect(listMessagesQuerySchema.safeParse({ include_internal: 'nope' }).success).toBe(false);
  });

  it('validates read receipts and message response payloads', () => {
    expect(markTicketReadRequestSchema.parse({ up_to_message_id: idA }).up_to_message_id).toBe(idA);
    expect(
      markTicketReadResponseSchema.parse({
        ticket_id: idA,
        up_to_message_id: idB,
        marked_count: 3,
        unread_count: 0,
      }).marked_count,
    ).toBe(3);

    expect(
      ticketMessageResponseSchema.parse({
        id: idB,
        ticket_id: idA,
        sender_type: 'agent',
        sender_id: idA,
        type: 'text',
        content: 'Hello!',
        is_internal: false,
        mention_user_ids: [],
        attachment_ids: [],
        client_message_id: 'uuid-1',
        delivery_status: 'sent',
        delivered_at: null,
        read_at: null,
        edited_at: null,
        created_at: now,
        updated_at: now,
      }).delivery_status,
    ).toBe('sent');
  });
});

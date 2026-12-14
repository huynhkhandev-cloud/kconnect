import {
  WIDGET_SESSION_TTL_SECONDS,
  agentMessageSendPayloadSchema,
  agentPresenceSetPayloadSchema,
  agentTicketJoinPayloadSchema,
  agentTicketLeavePayloadSchema,
  agentTicketReadPayloadSchema,
  agentTypingPayloadSchema,
  realtimeErrorPayloadSchema,
  widgetIdentifyPayloadSchema,
  widgetMessageReadPayloadSchema,
  widgetMessageSendPayloadSchema,
  widgetPageViewedPayloadSchema,
  widgetTypingPayloadSchema,
} from './realtime.schema';

describe('Realtime Socket.IO payload schemas (docs/07-realtime-events.md)', () => {
  const idA = '507f1f77bcf86cd799439011';
  const idB = '507f1f77bcf86cd799439012';

  it('validates agent namespace command payloads strictly', () => {
    expect(WIDGET_SESSION_TTL_SECONDS).toBe(86_400);
    expect(agentTicketJoinPayloadSchema.parse({ ticket_id: idA }).ticket_id).toBe(idA);
    expect(agentTicketLeavePayloadSchema.parse({ ticket_id: idA }).ticket_id).toBe(idA);
    expect(
      agentMessageSendPayloadSchema.parse({
        ticket_id: idA,
        content: 'Hello from socket',
        client_message_id: 'sock-msg-1',
      }),
    ).toMatchObject({ type: 'text', attachment_ids: [], mention_user_ids: [] });
    expect(agentTypingPayloadSchema.parse({ ticket_id: idA }).is_internal).toBe(false);
    expect(
      agentTicketReadPayloadSchema.parse({ ticket_id: idA, up_to_message_id: idB })
        .up_to_message_id,
    ).toBe(idB);
    expect(agentPresenceSetPayloadSchema.parse({ availability: 'busy' }).availability).toBe('busy');
    expect(
      realtimeErrorPayloadSchema.parse({ code: 'rate_limited', message: 'Too fast' }).code,
    ).toBe('rate_limited');
    expect(agentTicketJoinPayloadSchema.safeParse({ ticket_id: idA, extra: 1 }).success).toBe(
      false,
    );
  });

  it('validates widget namespace command payloads strictly', () => {
    expect(widgetMessageSendPayloadSchema.parse({ content: 'Hi!' }).attachment_ids).toEqual([]);
    expect(widgetTypingPayloadSchema.parse({})).toEqual({});
    expect(widgetMessageReadPayloadSchema.parse({ up_to_message_id: idA }).up_to_message_id).toBe(
      idA,
    );
    expect(
      widgetPageViewedPayloadSchema.parse({ url: 'https://shop.example.com/p/1', title: 'Item 1' })
        .url,
    ).toBe('https://shop.example.com/p/1');
    expect(widgetIdentifyPayloadSchema.parse({ email: 'a@b.com' }).email).toBe('a@b.com');
  });
});

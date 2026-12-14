import {
  contactDetailResponseSchema,
  contactResponseSchema,
  contactTicketsQuerySchema,
  createContactRequestSchema,
  identifyContactPayloadSchema,
  listContactsQuerySchema,
  sessionContextInputSchema,
  updateContactRequestSchema,
} from './contacts.schema';

describe('Contacts schemas (FR-CON-001..006)', () => {
  it('validates create, update, identify, and context payloads strictly', () => {
    const created = createContactRequestSchema.parse({
      external_id: 'usr_123',
      name: 'Minh Tran',
      email: 'minh@example.com',
      phone: '+84901234567',
      custom_fields: { plan: 'enterprise', seats: 12 },
    });
    expect(created.email).toBe('minh@example.com');

    expect(
      createContactRequestSchema.safeParse({
        custom_fields: { $where: '1==1' },
      }).success,
    ).toBe(false);

    const updated = updateContactRequestSchema.parse({
      notes: 'VIP account',
      is_blocked: true,
    });
    expect(updated.is_blocked).toBe(true);

    const identified = identifyContactPayloadSchema.parse({
      external_id: 'usr_123',
      email: 'minh@example.com',
      hash: '0123456789abcdef0123456789abcdef',
      attributes: { tier: 'gold' },
    });
    expect(identified.external_id).toBe('usr_123');

    const ctx = sessionContextInputSchema.parse({
      page_url: 'https://shop.example.com/checkout',
      referrer: 'https://google.com',
    });
    expect(ctx.page_url).toBe('https://shop.example.com/checkout');
  });

  it('parses listContactsQuerySchema including comma-separated tag_ids and rejects unknown keys', () => {
    const tagA = '507f1f77bcf86cd799439011';
    const tagB = '507f1f77bcf86cd799439012';
    const parsed = listContactsQuerySchema.parse({
      q: 'minh',
      tag_ids: `${tagA}, ${tagB}`,
      page: '2',
      limit: '15',
    });
    expect(parsed.tag_ids).toEqual([tagA, tagB]);
    expect(parsed.page).toBe(2);
    expect(parsed.limit).toBe(15);

    expect(listContactsQuerySchema.parse({ tag_ids: ' , ' }).tag_ids).toBeUndefined();
    expect(listContactsQuerySchema.parse({ tag_ids: [tagA] }).tag_ids).toEqual([tagA]);
    expect(listContactsQuerySchema.safeParse({ unknown: 'x' }).success).toBe(false);
    expect(contactTicketsQuerySchema.parse({ limit: '10' }).limit).toBe(10);
  });

  it('validates contact response and detail schemas', () => {
    const id = '507f1f77bcf86cd799439011';
    const now = '2026-12-14T10:00:00.000Z';
    const base = contactResponseSchema.parse({
      id,
      external_id: 'usr_123',
      name: 'Minh Tran',
      email: 'minh@example.com',
      phone: null,
      avatar_url: null,
      visitor_ids: ['vis_1'],
      is_identity_verified: true,
      locale: 'vi',
      custom_fields: { plan: 'pro' },
      tag_ids: [],
      notes: '',
      last_seen_at: now,
      last_context: {
        page_url: 'https://shop.example.com',
        referrer: null,
        user_agent: 'Mozilla/5.0',
        ip_hash: 'abc123',
        country: 'VN',
        device_type: 'desktop',
      },
      ticket_count: 1,
      last_agent_id: null,
      is_blocked: false,
      created_at: now,
      updated_at: now,
    });
    expect(base.ticket_count).toBe(1);

    const detail = contactDetailResponseSchema.parse({
      ...base,
      recent_tickets: [
        {
          id: '507f1f77bcf86cd799439022',
          code: 'KC-000001',
          subject: 'Need invoice',
          status: 'open',
          priority: 'normal',
          created_at: now,
          last_message_at: now,
        },
      ],
    });
    expect(detail.recent_tickets).toHaveLength(1);
  });
});

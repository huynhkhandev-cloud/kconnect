import {
  channelEmbedSnippetResponseSchema,
  channelResponseSchema,
  createChannelRequestSchema,
  exactOriginSchema,
  isValidExactOrigin,
  listChannelsQuerySchema,
  rotateChannelTokenResponseSchema,
  rotateIdentitySecretResponseSchema,
  safeRecordMapSchema,
  updateChannelRequestSchema,
  widgetSettingsSchema,
} from './channels.schema';

describe('Channels schemas (FR-CHN-001, NFR-SEC-004)', () => {
  describe('exactOriginSchema & isValidExactOrigin', () => {
    it.each(['https://shop.example.com', 'http://localhost:3000', 'https://sub.domain.co.uk:8443'])(
      'accepts valid exact origin %s',
      (origin) => {
        expect(isValidExactOrigin(origin)).toBe(true);
        expect(exactOriginSchema.parse(origin)).toBe(origin);
      },
    );

    it.each([
      '',
      '   ',
      '*',
      'https://*',
      'https://*.example.com',
      'https://shop.example.com/',
      'https://shop.example.com/path',
      'https://shop.example.com?foo=bar',
      'https://shop.example.com#hash',
      'javascript:alert(1)',
      'ftp://example.com',
      'not-a-url',
    ])('rejects invalid or wildcard origin %s', (origin) => {
      expect(isValidExactOrigin(origin)).toBe(false);
      expect(exactOriginSchema.safeParse(origin).success).toBe(false);
    });
  });

  describe('safeRecordMapSchema', () => {
    it('accepts clean maps including nested arrays and objects', () => {
      const parsed = safeRecordMapSchema.parse({
        host: 'imap.example.com',
        nested: { port: 993, tags: [{ label: 'vip' }] },
      });
      expect(parsed.host).toBe('imap.example.com');
    });

    it('rejects MongoDB operator keys, dotted keys, and prototype keys', () => {
      expect(safeRecordMapSchema.safeParse({ $ne: 1 }).success).toBe(false);
      expect(safeRecordMapSchema.safeParse({ 'a.b': 1 }).success).toBe(false);
      expect(safeRecordMapSchema.safeParse({ nested: { $gt: 0 } }).success).toBe(false);
      const withConstructor = Object.create(null) as Record<string, unknown>;
      Object.defineProperty(withConstructor, 'constructor', {
        value: 'bad',
        enumerable: true,
      });
      expect(safeRecordMapSchema.safeParse(withConstructor).success).toBe(false);
    });
  });

  describe('createChannelRequestSchema & updateChannelRequestSchema', () => {
    it('applies defaults on create and rejects unknown properties', () => {
      const parsed = createChannelRequestSchema.parse({
        name: 'Storefront Chat',
        allowed_origins: ['https://shop.example.com'],
      });
      expect(parsed.type).toBe('web_chat');
      expect(parsed.is_active).toBe(true);
      expect(parsed.is_identity_verification_required).toBe(false);
      expect(parsed.requires_consent).toBe(false);
      expect(parsed.default_team_id).toBeNull();
      expect(parsed.business_hours_id).toBeNull();

      expect(
        createChannelRequestSchema.safeParse({
          name: 'Bad',
          allowed_origins: ['https://shop.example.com'],
          extra_field: true,
        }).success,
      ).toBe(false);
    });

    it('validates widget_settings and update payloads', () => {
      const settings = widgetSettingsSchema.parse({});
      expect(settings.primary_color).toBe('#1d4ed8');
      expect(settings.position).toBe('right');
      expect(settings.locale_default).toBe('vi');

      const update = updateChannelRequestSchema.parse({
        name: 'Updated Chat',
        widget_settings: {
          primary_color: '#0f766e',
          position: 'left',
          pre_chat_form: {
            is_enabled: true,
            fields: [{ key: 'order_number', label: 'Order #', type: 'text', required: true }],
          },
        },
      });
      expect(update.widget_settings?.primary_color).toBe('#0f766e');
    });
  });

  describe('listChannelsQuerySchema & response schemas', () => {
    it('coerces boolean query filters and rejects unknown keys', () => {
      expect(listChannelsQuerySchema.parse({ type: 'web_chat', is_active: 'true' })).toEqual({
        type: 'web_chat',
        is_active: true,
      });
      expect(listChannelsQuerySchema.parse({ is_active: 'false' })).toEqual({
        is_active: false,
      });
      expect(listChannelsQuerySchema.parse({ is_active: true })).toEqual({
        is_active: true,
      });
      expect(listChannelsQuerySchema.safeParse({ is_active: 'maybe' }).success).toBe(false);
      expect(listChannelsQuerySchema.safeParse({ unknown: '1' }).success).toBe(false);
    });

    it('validates response shapes strictly', () => {
      const id = '507f1f77bcf86cd799439011';
      const now = '2026-12-14T10:00:00.000Z';
      expect(
        channelResponseSchema.parse({
          id,
          name: 'Web Chat',
          type: 'web_chat',
          public_token: 'ch_pub_1234',
          has_identity_secret: true,
          allowed_origins: ['https://shop.example.com'],
          is_identity_verification_required: false,
          requires_consent: false,
          default_team_id: null,
          business_hours_id: null,
          widget_settings: widgetSettingsSchema.parse({}),
          is_active: true,
          created_at: now,
          updated_at: now,
        }).id,
      ).toBe(id);

      expect(
        rotateChannelTokenResponseSchema.parse({ id, public_token: 'ch_pub_new' }).public_token,
      ).toBe('ch_pub_new');
      expect(
        rotateIdentitySecretResponseSchema.parse({ id, identity_secret: 'ch_sec_new' })
          .identity_secret,
      ).toBe('ch_sec_new');
      expect(
        channelEmbedSnippetResponseSchema.parse({
          channel_id: id,
          public_token: 'ch_pub_new',
          script_url: 'http://localhost:4000/widget/v1/loader.js',
          snippet: '<script></script>',
        }).channel_id,
      ).toBe(id);
    });
  });
});

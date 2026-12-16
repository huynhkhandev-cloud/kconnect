import { supportResponse } from './support-privacy.util';

describe('support response privacy', () => {
  it('removes credentials and private agent notes at any depth without changing the original payload', () => {
    const input = {
      data: [
        {
          id: 'ticket',
          created_at: new Date(0),
          has_identity_secret: true,
          public_token: 'channel-id',
          settings: {
            imap: { password: 'hidden' },
            smtp_password: 'hidden',
            accessToken: 'hidden',
            api_key: 'hidden',
            webhookSecret: 'hidden',
            identity_secret_encrypted: 'hidden',
            nested: [
              {
                secret: 'hidden',
                apiToken: 'hidden',
                authorization: 'hidden',
                passwordHash: 'hidden',
                private_key: 'hidden',
              },
            ],
          },
          messages: [
            { visibility: 'private', content: 'hidden' },
            { metadata: { visibility: 'private' }, content: 'hidden' },
            { content: 'team', type: 'note' },
          ],
        },
      ],
      meta: { next_cursor: 'more' },
    };
    const value = supportResponse(input);
    expect(JSON.stringify(value)).not.toContain('hidden');
    expect(value).toMatchObject({
      data: [
        {
          id: 'ticket',
          created_at: new Date(0),
          has_identity_secret: true,
          public_token: 'channel-id',
          messages: [{ content: 'team' }],
        },
      ],
      meta: { next_cursor: 'more' },
    });
    expect(input.data[0]?.messages).toHaveLength(3);
    expect(supportResponse({ visibility: 'private', content: 'hidden' })).toBeNull();
  });
});

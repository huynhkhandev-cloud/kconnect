import type { AppConfigService } from '../../common/config/app-config.service';
import { CloudflareMailAdapter } from './cloudflare-mail.adapter';

function configWith(values: Record<string, string | undefined>): AppConfigService {
  return { get: (key: string) => values[key] } as AppConfigService;
}

const fullConfig = {
  CLOUDFLARE_ACCOUNT_ID: 'acc123',
  CLOUDFLARE_EMAIL_API_TOKEN: 'token-abc',
  MAIL_FROM: 'support@example.com',
};

describe('CloudflareMailAdapter', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  it('skips sending when credentials are not configured', async () => {
    const adapter = new CloudflareMailAdapter(configWith({}));

    await adapter.send({ to: 'a@example.com', subject: 'Hi', text: 'Body' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the message to the Cloudflare email sending endpoint', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const adapter = new CloudflareMailAdapter(configWith(fullConfig));

    await adapter.send({ to: 'a@example.com', subject: 'Hi', text: 'Body', html: '<p>Body</p>' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc123/email/sending/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-abc');
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'support@example.com',
      to: 'a@example.com',
      subject: 'Hi',
      text: 'Body',
      html: '<p>Body</p>',
    });
  });

  it('falls back to the default sender and omits html when absent', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const adapter = new CloudflareMailAdapter(configWith({ ...fullConfig, MAIL_FROM: undefined }));

    await adapter.send({ to: 'a@example.com', subject: 'Hi', text: 'Body' });

    const init = (fetchMock.mock.calls[0] as [string, RequestInit])[1];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.from).toBe('no-reply@kconnect.local');
    expect(body).not.toHaveProperty('html');
  });

  it('throws with the Cloudflare error details and never leaks the token', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ code: 10204, message: 'email.sending.error.email.sender_not_configured' }],
        }),
        { status: 403 },
      ),
    );
    const adapter = new CloudflareMailAdapter(configWith(fullConfig));

    const result = adapter.send({ to: 'a@example.com', subject: 'Hi', text: 'Body' });

    await expect(result).rejects.toThrow(/403.*10204.*sender_not_configured/);
    await expect(result).rejects.not.toThrow(/token-abc/);
  });

  it('rejects unsafe recipients before calling the API', async () => {
    const adapter = new CloudflareMailAdapter(configWith(fullConfig));

    await expect(
      adapter.send({ to: 'a@example.com\r\nbcc: x@y.com', subject: 'Hi', text: 'Body' }),
    ).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

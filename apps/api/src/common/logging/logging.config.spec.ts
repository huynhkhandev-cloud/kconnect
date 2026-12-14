import { Writable } from 'node:stream';
import type { Response } from 'express';
import pino from 'pino';
import {
  LOG_REDACT_PATHS,
  REQUEST_ID_HEADER,
  createPinoHttpOptions,
  resolveRequestId,
  type RequestWithId,
} from './logging.config';
import { RequestIdMiddleware } from './request-id.middleware';

describe('NFR-OBS-001 / T0.4.2 structured logging and request id', () => {
  it('redacts authorization headers, passwords, tokens, and secrets in JSON logs', () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk.toString('utf8'));
        callback();
      },
    });

    const logger = pino(
      {
        level: 'info',
        redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
      },
      sink,
    );

    logger.info(
      {
        request_id: '01JTESTREQ0000000000000000',
        req: { headers: { authorization: 'Bearer super-secret-jwt', cookie: 'rt=abc123' } },
        payload: {
          password: 'my-plain-password',
          refresh_token: 'raw-refresh-token',
          secret: 'hmac-secret-value',
        },
        token: 'top-level-token',
      },
      'request handled',
    );

    const rawLine = chunks.join('');
    expect(rawLine).not.toContain('super-secret-jwt');
    expect(rawLine).not.toContain('my-plain-password');
    expect(rawLine).not.toContain('raw-refresh-token');
    expect(rawLine).not.toContain('hmac-secret-value');
    expect(rawLine).not.toContain('top-level-token');
    expect(rawLine).not.toContain('rt=abc123');

    const parsed = JSON.parse(rawLine) as Record<string, unknown>;
    expect(parsed.request_id).toBe('01JTESTREQ0000000000000000');
    expect((parsed.req as { headers: Record<string, string> }).headers.authorization).toBe(
      '[REDACTED]',
    );
    expect((parsed.payload as Record<string, string>).password).toBe('[REDACTED]');
    expect((parsed.payload as Record<string, string>).refresh_token).toBe('[REDACTED]');
    expect(parsed.token).toBe('[REDACTED]');
  });

  it('reuses valid incoming X-Request-Id and generates ULID when missing or unsafe', () => {
    expect(resolveRequestId('req-valid-123456')).toBe('req-valid-123456');
    expect(resolveRequestId(['req-array-123456', 'ignored'])).toBe('req-array-123456');

    const generatedFromMissing = resolveRequestId(undefined);
    expect(generatedFromMissing).toHaveLength(26);

    const generatedFromUnsafe = resolveRequestId('bad id with spaces\r\ninjection');
    expect(generatedFromUnsafe).toHaveLength(26);
  });

  it('attaches request_id and echoes X-Request-Id header via middleware and pinoHttp options', () => {
    const middleware = new RequestIdMiddleware();
    const headers: Record<string, string> = {};
    const req = {
      headers: { [REQUEST_ID_HEADER]: 'req-incoming-9999' },
    } as unknown as RequestWithId;
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
    } as unknown as Response;

    let nextCalled = false;
    middleware.use(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(true);
    expect(req.requestId).toBe('req-incoming-9999');
    expect(headers[REQUEST_ID_HEADER]).toBe('req-incoming-9999');

    const opts = createPinoHttpOptions('info');
    const customProps = opts.customProps?.(req, res);
    expect(customProps).toEqual({ request_id: 'req-incoming-9999' });
  });
});

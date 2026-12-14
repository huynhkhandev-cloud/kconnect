import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES } from '@kconnect/shared';
import { AppError, ERROR_CODE_HTTP_STATUS } from './app-error.util';
import { AppExceptionFilter } from './app-exception.filter';

function createHttpHost(requestId?: string) {
  let statusCode = 200;
  let body: unknown = null;
  const headers: Record<string, string> = {};

  const request = {
    headers: requestId ? { 'x-request-id': requestId } : {},
    requestId,
  };

  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    status: (code: number) => {
      statusCode = code;
      return response;
    },
    json: (payload: unknown) => {
      body = payload;
      return response;
    },
  };

  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  return {
    host,
    getResult: () => ({ statusCode, body, headers }),
  };
}

describe('NFR-OBS-001 / T0.4.3 AppError and AppExceptionFilter', () => {
  const filter = new AppExceptionFilter();

  it('maps every shared ErrorCode to a valid HTTP status', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_CODE_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(ERROR_CODE_HTTP_STATUS[code]).toBeLessThan(600);
    }
    expect(ERROR_CODE_HTTP_STATUS.validation_failed).toBe(400);
    expect(ERROR_CODE_HTTP_STATUS.invalid_credentials).toBe(401);
    expect(ERROR_CODE_HTTP_STATUS.forbidden).toBe(403);
    expect(ERROR_CODE_HTTP_STATUS.ticket_not_found).toBe(404);
    expect(ERROR_CODE_HTTP_STATUS.version_conflict).toBe(409);
    expect(ERROR_CODE_HTTP_STATUS.rate_limited).toBe(429);
    expect(ERROR_CODE_HTTP_STATUS.service_unavailable).toBe(503);
  });

  it('serializes AppError into the error envelope with details and request_id', () => {
    const { host, getResult } = createHttpHost('req-err-123456');
    filter.catch(
      new AppError('validation_failed', 'Invalid request', [
        { field: 'priority', issue: 'invalid enum value' },
      ]),
      host,
    );

    const { statusCode, body } = getResult();
    expect(statusCode).toBe(400);
    expect(body).toEqual({
      success: false,
      data: null,
      error: {
        code: 'validation_failed',
        message: 'Invalid request',
        details: [{ field: 'priority', issue: 'invalid enum value' }],
      },
      meta: { request_id: 'req-err-123456' },
    });
  });

  it('maps NestJS HttpException statuses to standard error codes', () => {
    const { host, getResult } = createHttpHost('req-429-123456');
    filter.catch(new HttpException('Too Many Requests', HttpStatus.TOO_MANY_REQUESTS), host);

    const { statusCode, body } = getResult();
    expect(statusCode).toBe(429);
    expect(body).toEqual({
      success: false,
      data: null,
      error: {
        code: 'rate_limited',
        message: 'Too Many Requests',
      },
      meta: { request_id: 'req-429-123456' },
    });
  });

  it('masks unknown errors as 500 internal_error without leaking details', () => {
    const { host, getResult } = createHttpHost('req-500-123456');
    filter.catch(new Error('mongodb://secret-connection-failed'), host);

    const { statusCode, body } = getResult();
    expect(statusCode).toBe(500);
    expect(body).toEqual({
      success: false,
      data: null,
      error: {
        code: 'internal_error',
        message: 'An unexpected error occurred',
      },
      meta: { request_id: 'req-500-123456' },
    });
  });
});

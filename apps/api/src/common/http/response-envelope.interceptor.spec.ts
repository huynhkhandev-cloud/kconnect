import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of } from 'rxjs';
import { withCursorMeta, withPageMeta } from './envelope.decorator';
import { ResponseEnvelopeInterceptor } from './response-envelope.interceptor';

function createContext(
  requestId: string,
  skip = false,
): {
  context: ExecutionContext;
  reflector: Reflector;
} {
  const reflector = {
    getAllAndOverride: () => skip,
  } as unknown as Reflector;

  const context = {
    getType: () => 'http',
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ requestId, headers: {} }),
    }),
  } as unknown as ExecutionContext;

  return { context, reflector };
}

describe('NFR-OBS-001 / T0.4.3 ResponseEnvelopeInterceptor', () => {
  it('wraps plain objects into {success, data, error, meta}', async () => {
    const { context, reflector } = createContext('req-env-0001');
    const interceptor = new ResponseEnvelopeInterceptor(reflector);
    const result = await firstValueFrom(
      interceptor.intercept(context, { handle: () => of({ status: 'ok' }) }),
    );
    expect(result).toEqual({
      success: true,
      data: { status: 'ok' },
      error: null,
      meta: { request_id: 'req-env-0001' },
    });
  });

  it('merges page and cursor pagination metadata into meta', async () => {
    const { context, reflector } = createContext('req-env-0002');
    const interceptor = new ResponseEnvelopeInterceptor(reflector);

    const paged = await firstValueFrom(
      interceptor.intercept(context, {
        handle: () => of(withPageMeta([{ id: '1' }], { page: 1, limit: 20, total: 1 })),
      }),
    );
    expect(paged).toEqual({
      success: true,
      data: [{ id: '1' }],
      error: null,
      meta: { request_id: 'req-env-0002', page: 1, limit: 20, total: 1 },
    });

    const cursored = await firstValueFrom(
      interceptor.intercept(context, {
        handle: () =>
          of(withCursorMeta([{ id: '1' }], { limit: 25, next_cursor: 'abc', has_more: true })),
      }),
    );
    expect(cursored).toEqual({
      success: true,
      data: [{ id: '1' }],
      error: null,
      meta: { request_id: 'req-env-0002', limit: 25, next_cursor: 'abc', has_more: true },
    });
  });

  it('bypasses wrapping when SkipEnvelope is active', async () => {
    const { context, reflector } = createContext('req-env-0003', true);
    const interceptor = new ResponseEnvelopeInterceptor(reflector);
    const result = await firstValueFrom(
      interceptor.intercept(context, { handle: () => of('raw-body') }),
    );
    expect(result).toBe('raw-body');
  });
});

import { TenantContext } from '../tenancy/tenant-context.util';
import { supportResponse } from '../tenancy/support-privacy.util';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import { REQUEST_ID_HEADER, resolveRequestId, type RequestWithId } from '../logging/logging.config';
import { isPaginatedResult, SKIP_ENVELOPE_KEY } from './envelope.decorator';

export interface SuccessEnvelope<TData = unknown> {
  success: true;
  data: TData;
  error: null;
  meta: {
    request_id: string;
    [key: string]: unknown;
  };
}

@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return next.handle();
    }

    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ENVELOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<RequestWithId>();
    const requestId =
      typeof request.requestId === 'string'
        ? request.requestId
        : resolveRequestId(request.headers[REQUEST_ID_HEADER]);

    const support = Boolean(TenantContext.get()?.supportSessionId);
    return next.handle().pipe(
      map((payload: unknown): SuccessEnvelope => {
        if (isPaginatedResult(payload)) {
          return {
            success: true,
            data: support ? supportResponse(payload.data) : payload.data,
            error: null,
            meta: {
              request_id: requestId,
              ...payload.meta,
            },
          };
        }

        return {
          success: true,
          data: support ? supportResponse(payload ?? null) : (payload ?? null),
          error: null,
          meta: { request_id: requestId },
        };
      }),
    );
  }
}

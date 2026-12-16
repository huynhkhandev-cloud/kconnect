import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, mergeMap, type Observable } from 'rxjs';
import { isPaginatedResult } from '../../../common/http/envelope.decorator';
import type { SupportRequest } from '../../../common/tenancy/support-access.port';

function responseCount(value: unknown) {
  if (isPaginatedResult(value)) return value.data.length;
  if (value && typeof value === 'object' && 'data' in value && Array.isArray(value.data))
    return value.data.length;
  if (Array.isArray(value)) return value.length;
  return value == null ? 0 : 1;
}

@Injectable()
export class SupportAuditInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request =
      context.getType() === 'http'
        ? context.switchToHttp().getRequest<SupportRequest>()
        : undefined;
    const record = request?.supportAudit;
    if (!record) return next.handle();
    return next.handle().pipe(
      catchError(async (error: unknown) => {
        await record('failed', 0);
        throw error;
      }),
      mergeMap(async (value: unknown) => {
        await record('success', responseCount(value));
        return value;
      }),
    );
  }
}

import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { TenantContext, type TenantContextData } from './tenant-context.util';

interface ResolvedRequest {
  tenant?: TenantContextData;
}

// API tokens and widget sessions resolve after middleware. Socket callbacks also
// need to re-enter the verified tenant context when Nest subscribes to a handler.
@Injectable()
export class ResolvedTenantInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request =
      context.getType() === 'ws'
        ? context.switchToWs().getClient<{ data: ResolvedRequest }>().data
        : context.switchToHttp().getRequest<ResolvedRequest>();
    const tenant = request.tenant;
    if (!tenant) return next.handle();
    return new Observable((subscriber) =>
      TenantContext.run(tenant, () => next.handle().subscribe(subscriber)),
    );
  }
}

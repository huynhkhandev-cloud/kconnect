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

// Socket.IO callbacks do not inherit the handshake's AsyncLocalStorage.
// Enter the verified scope when Nest actually subscribes to each handler.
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

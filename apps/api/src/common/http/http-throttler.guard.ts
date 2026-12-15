import { ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

import type { Request } from 'express';
import {
  API_TOKEN_LOOKUP,
  isApiToken,
  type ApiTokenLookupPort,
  type AuthenticatedApiToken,
} from '../auth/api-token-lookup.port';
import { IS_PUBLIC_KEY } from '../auth/auth.decorator';

@Injectable()
export class HttpThrottlerGuard extends ThrottlerGuard {
  @Optional()
  @Inject(API_TOKEN_LOOKUP)
  private readonly tokens?: ApiTokenLookupPort;

  protected override async getTracker(
    req: Record<string, unknown>,
    context?: ExecutionContext,
  ): Promise<string> {
    // Public endpoints (especially login) and invalid tokens always use the IP limit.
    if (
      context &&
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return super.getTracker(req);
    }
    const request = req as unknown as Request & { apiToken?: AuthenticatedApiToken };
    const auth = request.headers.authorization;
    if (auth?.startsWith('Bearer ')) {
      const token = auth.slice('Bearer '.length).trim();
      if (isApiToken(token) && this.tokens) {
        const resolved = await this.tokens.authenticateRawToken(token);
        if (resolved) {
          request.apiToken = resolved;
          return 'api_token:' + resolved.id;
        }
      }
    }
    return super.getTracker(req);
  }

  protected override generateKey(context: ExecutionContext, tracker: string, name: string): string {
    if (tracker.startsWith('api_token:')) return tracker;
    return super.generateKey(context, tracker, name);
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }
    return super.canActivate(context);
  }
}

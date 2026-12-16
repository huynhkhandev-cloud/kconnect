import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../auth/jwt-token.util';
import { AppConfigService } from '../config/app-config.service';
import { TenantContext } from './tenant-context.util';

/**
 * Resolves TenantContext from verified JWT `wid` claims on incoming HTTP requests
 * so downstream guards, services, and repositories execute inside AsyncLocalStorage
 * (S6.1 / T6.1.1, docs/17-saas-multitenancy.md §4).
 *
 * Never reads `workspace_id` from request body, query params, or untrusted headers.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  constructor(private readonly config: AppConfigService) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.startsWith('kc_live_')) {
      next();
      return;
    }

    try {
      const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));
      if (claims.wid) {
        TenantContext.run(
          {
            workspaceId: claims.wid,
            actorUserId: claims.sub,
            workspaceRole: claims.wrole === 'viewer' ? undefined : claims.wrole,
            impersonatedBy: claims.impersonated_by,
            supportSessionId: claims.sm,
            supportMode: claims.sm_mode,
            source: 'http',
          },
          () => next(),
        );
        return;
      }
    } catch {
      // Invalid/expired tokens are rejected downstream by AuthGuard
    }

    next();
  }
}

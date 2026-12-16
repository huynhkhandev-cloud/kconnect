import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiTokenScope, Permission } from '@kconnect/shared';
import type { Request } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { isApiToken, type AuthenticatedApiToken } from './api-token-lookup.port';
import { verifyWidgetSessionToken, type WidgetSessionClaims } from './widget-session-token.util';
import { IS_PUBLIC_KEY, WIDGET_SESSION_KEY } from './auth.decorator';
import type { AuthenticatedUser } from './auth-user.types';
import { AUTH_USER_LOOKUP, type AuthUserLookupPort } from './auth-user-lookup.port';
import { verifyAccessToken } from './jwt-token.util';
import { getPermissionsForRole } from './permission-matrix.constants';

interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  widgetSession?: WidgetSessionClaims;
  apiToken?: AuthenticatedApiToken;
}

function mapApiTokenScopesToPermissions(scopes: ApiTokenScope[]): Permission[] {
  const perms = new Set<Permission>();
  for (const scope of scopes) {
    if (scope === 'tickets:read') {
      perms.add('tickets:read');
      perms.add('tickets:read_all');
    } else if (scope === 'tickets:write') {
      perms.add('tickets:read');
      perms.add('tickets:read_all');
      perms.add('tickets:reply');
      perms.add('tickets:note');
      perms.add('tickets:claim');
      perms.add('tickets:assign');
    } else if (scope === 'contacts:read') {
      perms.add('contacts:read');
    } else if (scope === 'contacts:write') {
      perms.add('contacts:read');
      perms.add('contacts:write');
    } else if (scope === 'reports:read') {
      perms.add('reports:read');
    }
  }
  return Array.from(perms);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfigService,
    @Optional()
    @Inject(AUTH_USER_LOOKUP)
    private readonly userLookup?: AuthUserLookupPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;
    const widgetToken = request.headers['x-widget-session'];
    if (
      !authHeader &&
      typeof widgetToken === 'string' &&
      this.reflector.get<boolean>(WIDGET_SESSION_KEY, context.getHandler())
    ) {
      request.widgetSession = verifyWidgetSessionToken(
        widgetToken.trim(),
        this.config.get('JWT_ACCESS_SECRET'),
      );
      return true;
    }
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('unauthenticated', 'Authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('unauthenticated', 'Authentication required');
    }

    if (isApiToken(token)) {
      const apiToken = request.apiToken;
      if (!apiToken) {
        throw new AppError('unauthenticated', 'Invalid, revoked, or expired API token');
      }
      const owner = await this.userLookup?.findAuthSnapshotById(apiToken.createdByUserId);
      if (owner?.status !== 'active' || (!apiToken.workspaceId && owner.role !== 'admin')) {
        throw new AppError('unauthenticated', 'API token issuer is no longer an active admin');
      }
      request.user = {
        id: apiToken.createdByUserId,
        role: 'manager',
        sid: `api_token:${apiToken.id}`,
        permissions: mapApiTokenScopesToPermissions(apiToken.scopes),
        teamMemberships: [],
        authType: 'api_token',
        workspaceId: apiToken.workspaceId,
        apiTokenScopes: apiToken.scopes,
      };
      return true;
    }

    const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));

    if (!this.userLookup) {
      request.user = {
        id: claims.sub,
        role: claims.role,
        sid: claims.sid,
        permissions: getPermissionsForRole(claims.role, false),
        teamMemberships: [],
        workspaceId: claims.wid,
        workspaceRole: claims.wrole === 'viewer' ? undefined : claims.wrole,
        platformRole: claims.pr,
        impersonatedBy: claims.impersonated_by,
        supportSessionId: claims.sm,
        supportVersion: claims.smv,
        supportMode: claims.sm_mode,
      };
      return true;
    }

    const snapshot = await this.userLookup.findAuthSnapshotById(claims.sub);
    if (!snapshot) {
      throw new AppError('unauthenticated', 'Authentication required');
    }
    if (snapshot.status === 'disabled') {
      throw new AppError('account_disabled', 'Account has been disabled');
    }
    if (snapshot.sessionVersion !== claims.sv)
      throw new AppError('unauthenticated', 'Session revoked');
    if (snapshot.status !== 'active') {
      throw new AppError('unauthenticated', 'Account is not active');
    }

    const isTeamLead = snapshot.teamMemberships.some((m) => m.role === 'lead');
    request.user = {
      id: snapshot.id,
      role: snapshot.role,
      sid: claims.sid,
      permissions: getPermissionsForRole(snapshot.role, isTeamLead),
      teamMemberships: snapshot.teamMemberships,
      workspaceId: claims.wid,
      workspaceRole: claims.wrole === 'viewer' ? undefined : claims.wrole,
      platformRole: claims.pr,
      impersonatedBy: claims.impersonated_by,
      supportSessionId: claims.sm,
      supportVersion: claims.smv,
      supportMode: claims.sm_mode,
    };

    return true;
  }
}

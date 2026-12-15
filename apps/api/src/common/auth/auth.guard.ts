import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { IS_PUBLIC_KEY } from './auth.decorator';
import type { AuthenticatedUser } from './auth-user.types';
import { AUTH_USER_LOOKUP, type AuthUserLookupPort } from './auth-user-lookup.port';
import { verifyAccessToken } from './jwt-token.util';
import { getPermissionsForRole } from './permission-matrix.constants';

interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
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
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('unauthenticated', 'Authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('unauthenticated', 'Authentication required');
    }

    const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));

    if (!this.userLookup) {
      request.user = {
        id: claims.sub,
        role: claims.role,
        sid: claims.sid,
        permissions: getPermissionsForRole(claims.role, false),
        teamMemberships: [],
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
    };

    return true;
  }
}
